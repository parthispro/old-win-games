#!/usr/bin/env python3
"""Extract and optimize Purble Place assets from OGFiles into public/purble-assets/."""

import io
import json
import os
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
import pefile
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OG_DIR = ROOT / "OGFiles" / "Purble Place"
PUBLIC = ROOT / "public"
ASSETS = PUBLIC / "purble-assets"
SHEETS_DIR = ASSETS / "sheets"
BG_DIR = ASSETS / "bg"
SFX_DIR = ASSETS / "sfx"
DATA_DIR = ASSETS / "data"


def load_pe_data_map():
    data_map = {}
    for dll_name in ("PurblePlace.dll", "PurblePlace2.dll"):
        pe = pefile.PE(str(OG_DIR / dll_name))
        for rt in pe.DIRECTORY_ENTRY_RESOURCE.entries:
            tname = str(rt.name) if rt.name else str(rt.struct.Id)
            if tname != "DATA":
                continue
            for entry in rt.directory.entries:
                key = str(entry.name).replace("\\", "/").upper()
                lang = entry.directory.entries[0]
                raw = pe.get_data(lang.data.struct.OffsetToData, lang.data.struct.Size)
                # PurblePlace2 overrides/adds newer XMLs/assets if duplicated
                data_map[key] = raw
    return data_map


def parse_xml_bytes(raw: bytes):
    text = raw.decode("utf-8-sig", errors="replace").strip()
    # Clean stray leading backtick/comment quirks seen in Purble Place XMLs
    text = text.replace("\n`", "\n")
    try:
        return ET.fromstring(text)
    except ET.ParseError:
        return None


def strip_loc(val: str | None) -> str:
    if not val:
        return ""
    s = val.strip()
    if "//" in s:
        s = s.split("//", 1)[0].strip()
    if s.startswith("|"):
        parts = s.split("|")
        if len(parts) >= 4:
            s = "|".join(parts[3:]).strip()
    return s


def norm_sheet_name(tex: str) -> str:
    t = tex.strip().replace("\\", "/")
    if "/" in t:
        t = t.split("/")[-1]
    if t.lower().endswith(".sht"):
        t = t[:-4]
    return t.lower()


def parse_sprite(xml_el: ET.Element):
    if xml_el is None:
        return None
    if xml_el.attrib.get("Type") not in ("Sprite", "Button"):
        return None
    w = int(xml_el.findtext("SourceWidth") or 0)
    h = int(xml_el.findtext("SourceHeight") or 0)
    rx = int(xml_el.findtext("RegistrationX") or 0)
    ry = int(xml_el.findtext("RegistrationY") or 0)
    anims = []
    for a in xml_el.findall("Animation"):
        tex = (a.findtext("Texture") or "").strip()
        if not tex:
            continue
        sheet = norm_sheet_name(tex) if tex.lower().startswith("sheets\\") else tex.replace("\\", "/")
        anims.append({
            "s": sheet,
            "x": int(a.findtext("SheetOffsetX") or 0),
            "y": int(a.findtext("SheetOffsetY") or 0),
            "fc": int(a.findtext("FrameCount") or 1),
            "fpr": int(a.findtext("FramesPerRow") or 1),
        })
    return {"w": w, "h": h, "rx": rx, "ry": ry, "a": anims}


def parse_movie(xml_el: ET.Element, sprites_out: dict, xml_map: dict):
    anims = xml_el.find("Animations")
    if anims is None:
        return None
    images = {}
    for idef in anims.findall("Images/ImageDef"):
        name = idef.attrib.get("name", "")
        xrel = (idef.attrib.get("xml") or "").replace("\\", "/").upper()
        if name and xrel:
            sp_key = xrel
            if sp_key not in sprites_out and sp_key in xml_map:
                sp = parse_sprite(xml_map[sp_key])
                if sp:
                    sprites_out[sp_key] = sp
            images[name] = sp_key
    lib = anims.find("Library")
    if lib is None:
        return None
    fc = int(lib.attrib.get("frameCount") or 1)
    fps = int(lib.attrib.get("fps") or lib.attrib.get("FPS") or 12)
    instances = []
    for inst in lib.findall("ImageInstance"):
        iname = inst.attrib.get("name", "")
        frames = []
        for fr in inst.findall("Frame"):
            fobj = [int(fr.attrib.get("num", 0))]
            # [num, x, y, xscale, yscale, rot, alpha] with None for unchanged
            keys = ("x", "y", "xscale", "yscale", "rotation", "alpha")
            vals = [float(fr.attrib[k]) if k in fr.attrib else None for k in keys]
            # Trim trailing Nones
            while vals and vals[-1] is None:
                vals.pop()
            fobj.extend(vals)
            frames.append(fobj)
        instances.append({"i": iname, "f": frames})
    return {"fc": fc, "fps": fps, "imgs": images, "inst": instances}


def collect_sprite(xml_path: str, sprites_out: dict, xml_map: dict):
    key = xml_path.strip().replace("\\", "/").upper()
    if key not in sprites_out and key in xml_map:
        sp = parse_sprite(xml_map[key])
        if sp:
            sprites_out[key] = sp
    return key


def main():
    for d in (SHEETS_DIR, BG_DIR, SFX_DIR, DATA_DIR):
        d.mkdir(parents=True, exist_ok=True)

    # 1. Copy home page PNG & favicon PNG
    shutil.copy2(OG_DIR / "PurblePlaceMCE.png", PUBLIC / "purble-place.png")
    pe_exe = pefile.PE(str(OG_DIR / "PurblePlace.exe"))
    for rt in pe_exe.DIRECTORY_ENTRY_RESOURCE.entries:
        tname = str(rt.name) if rt.name else str(pe_exe.RESOURCE_TYPE.get(rt.struct.Id, rt.struct.Id)) if hasattr(pe_exe, "RESOURCE_TYPE") else str(rt.struct.Id)
        if tname == "PNG" or rt.struct.Id == 0:
            for e in rt.directory.entries:
                if str(e.name or e.struct.Id) == "177":
                    l = e.directory.entries[0]
                    (PUBLIC / "purble-place-icon.png").write_bytes(
                        pe_exe.get_data(l.data.struct.OffsetToData, l.data.struct.Size)
                    )

    data_map = load_pe_data_map()

    # 2. Extract and composite all 19 1x sprite sheets -> WebP
    sheet_files = {}
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        for key in sorted(data_map):
            if key.startswith("SHEETS/") and key.endswith(".JPG") and "X2" not in key:
                stem = key[:-4]
                cab_key = stem + ".BMP.CAB"
                if cab_key not in data_map:
                    continue
                cab_file = tmp_path / "sheet.cab"
                cab_file.write_bytes(data_map[cab_key])
                for old in tmp_path.glob("*.bmp"):
                    old.unlink()
                for old in tmp_path.glob("*.BMP"):
                    old.unlink()
                subprocess.run(["cabextract", "-q", "-d", str(tmp_path), str(cab_file)], check=True)
                bmps = list(tmp_path.glob("*.bmp")) + list(tmp_path.glob("*.BMP"))
                rgb = Image.open(io.BytesIO(data_map[key])).convert("RGB")
                alpha = Image.open(bmps[0]).convert("L")
                rgb.putalpha(alpha)
                sname = Path(stem).name.lower()
                out_path = SHEETS_DIR / f"{sname}.webp"
                rgb.save(out_path, "WEBP", quality=88, alpha_quality=96, method=6)
                sheet_files[sname] = f"sheets/{sname}.webp"

    # 3. Convert standalone backgrounds/effects -> WebP (use X2 1600x992 HD versions where available)
    bg_sources = {
        "purble_bg": "UI/PURBLEPLACE/PURBLEPLACEBACKGROUNDX2.JPG",
        "purble_fg": "UI/PURBLEPLACE/PURBLEPLACEFOREGROUNDX2.PNG",
        "loading": "UI/PURBLEPLACE/LOADINGX2.JPG",
        "pairs_bg": "UI/CONCENTRATION/BACKGROUNDX2.PNG",
        "pairs_board": "UI/CONCENTRATION/GAMEBOARDX2.PNG",
        "cakes_bg": "UI/COMFYCAKES/COMFYCAKESBACKGROUND2X2.JPG",
        "shop_bg": "UI/BUILDAPURBLE/BACKGROUNDX2.PNG",
        "mini_star": "UI/CONCENTRATION/MINISTAREXPLOSIONX2.PNG",
        "sparkle_y": "UI/CONCENTRATION/SPARKELX2_Y.PNG",
    }
    bg_files = {}
    for name, rkey in bg_sources.items():
        im = Image.open(io.BytesIO(data_map[rkey]))
        out_path = BG_DIR / f"{name}.webp"
        if im.mode in ("RGBA", "LA") or "transparency" in im.info:
            im.convert("RGBA").save(out_path, "WEBP", quality=88, alpha_quality=95, method=6)
        else:
            im.convert("RGB").save(out_path, "WEBP", quality=88, method=6)
        bg_files[name] = f"bg/{name}.webp"

    # 4. Parse all XMLs
    xml_map = {}
    for k, raw in data_map.items():
        if k.endswith(".XML"):
            el = parse_xml_bytes(raw)
            if el is not None:
                xml_map[k] = el

    # 5. Convert Audio SFX -> MP3
    audio_xml = xml_map["AUDIO/AUDIO.XML"]
    sound_map = {}
    sound_list = []
    converted_wmas = {}
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        for snd in audio_xml.findall("Sounds/*"):
            tag = snd.tag
            f = (snd.findtext("File") or "").strip().replace("\\", "/")
            vol = int(snd.findtext("Volume") or 30)
            if not f:
                sound_list.append(None)
                continue
            rkey = f"AUDIO/SFX/{f}".upper()
            # Resolve known typos in AUDIO.XML
            if rkey not in data_map:
                if f.upper().endswith("PINKMOUTH3.WMA"):
                    rkey = "AUDIO/SFX/PURBLESHOP/PURBLES_REDMOUTH3.WMA"
                elif f.upper().endswith("YELLOWNOSE.WMA"):
                    rkey = "AUDIO/SFX/PURBLESHOP/PURBLES_YELLOWNOSE.WMA"
            if rkey not in data_map:
                sound_list.append(None)
                continue
            if rkey not in converted_wmas:
                safe_name = f.replace("/", "_").rsplit(".", 1)[0].lower() + ".mp3"
                in_wma = tmp_path / "in.wma"
                out_mp3 = SFX_DIR / safe_name
                in_wma.write_bytes(data_map[rkey])
                subprocess.run(
                    [
                        "ffmpeg", "-y", "-loglevel", "error", "-fflags", "+igndts",
                        "-i", str(in_wma), "-ac", "1", "-ar", "22050", "-b:a", "48k",
                        str(out_mp3),
                    ],
                    check=True,
                )
                converted_wmas[rkey] = f"sfx/{safe_name}"
            entry = {"f": converted_wmas[rkey], "v": min(1.0, max(0.05, vol / 45.0))}
            sound_map[tag] = entry
            sound_list.append(entry)

    # 6. Build shared.json (Town Hub + common UI buttons + sounds + sheets + bg)
    shared_sprites = {}
    for sp in (
        "UI/PURBLEPLACE/BUILDAPURBLEBUTTON.XML",
        "UI/PURBLEPLACE/COMFYCAKESBUTTON.XML",
        "UI/PURBLEPLACE/PURBLECONCENTRATIONBUTTON.XML",
        "UI/PURBLEPLACE/EXITBUTTON.XML",
        "UI/PURBLEPLACE/RETURNTOMAINMENU.XML",
        "UI/PURBLEPLACE/NEWGAMEBUTTON.XML",
        "UI/PURBLEPLACE/EXITGAMEBUTTON.XML",
        "UI/PURBLEPLACE/CLOUD1.XML",
        "UI/PURBLEPLACE/CLOUD2.XML",
        "UI/PURBLEPLACE/CLOUD3.XML",
        "UI/PURBLEPLACE/CLOUD4.XML",
    ):
        collect_sprite(sp, shared_sprites, xml_map)

    clouds_movie = parse_movie(xml_map["UI/PURBLEPLACE/CLOUDSMOVIE.XML"], shared_sprites, xml_map)
    shared_data = {
        "sheets": sheet_files,
        "bg": bg_files,
        "sounds": sound_map,
        "soundList": sound_list,
        "sprites": shared_sprites,
        "clouds": clouds_movie,
    }
    (DATA_DIR / "shared.json").write_text(json.dumps(shared_data, separators=(",", ":")))

    # 7. Build pairs.json
    pairs_sprites = {}
    for sp in (
        "UI/CONCENTRATION/CARD_GLOW.XML",
        "UI/CONCENTRATION/CARD_SHADOW.XML",
        "UI/CONCENTRATION/TILECOVER.XML",
        "UI/CONCENTRATION/TILEGLOW.XML",
        "UI/CONCENTRATION/BLANKCARDBUTTON.XML",
        "UI/CONCENTRATION/SNEAKPEAKAREA.XML",
        "UI/CONCENTRATION/SNEAKPEAKBUTTON.XML",
        "UI/CONCENTRATION/SNEAKPEAKICON.XML",
        "UI/CONCENTRATION/SNEAKPEAKMINIICON.XML",
        "UI/CONCENTRATION/CARDSNEAKPEAKICON.XML",
        "UI/CONCENTRATION/JAR_BASE.XML",
        "UI/CONCENTRATION/JAR_BACKGROUND.XML",
        "UI/CONCENTRATION/JAR_FOREGROUND.XML",
        "UI/CONCENTRATION/TIMERBAR.XML",
        "UI/CONCENTRATION/GREENTIMERBAR.XML",
        "UI/CONCENTRATION/REDTIMERBAR.XML",
        "UI/CONCENTRATION/PROGRESSBAR.XML",
        "UI/CONCENTRATION/SPARKLESPRITE.XML",
        "UI/CONCENTRATION/SPARKLESPRITE_Y.XML",
        "UI/CONCENTRATION/COINGLOW.XML",
        "UI/CONCENTRATION/COIN_ANIMATE.XML",
        "UI/CONCENTRATION/HIGHLITE_OUTLINE.XML",
        "UI/CONCENTRATION/BURST.XML",
    ):
        collect_sprite(sp, pairs_sprites, xml_map)

    # All sprites in UI/CONCENTRATION/
    for k in xml_map:
        if k.startswith("UI/CONCENTRATION/"):
            sp = parse_sprite(xml_map[k])
            if sp:
                pairs_sprites[k] = sp

    cards_xml = xml_map["UI/CONCENTRATION/CARDS.XML"]
    cards_list = []
    for c in cards_xml.findall("Card"):
        cid = int(c.findtext("id") or 0)
        tp = int(c.findtext("type") or 0)
        chef = (c.findtext("chefitem") or "").lower().endswith("true")
        path = (c.findtext("path") or "").strip().replace("\\", "/").upper()
        if path not in pairs_sprites:
            if "PEARHEADFLIP" in path:
                path = "UI/CONCENTRATION/LIGHTBLUEHEAD.XML"
            elif "TWOLAYERRECTANGLEFLIP" in path:
                path = "UI/CONCENTRATION/TWOLAYERRECTFLIP.XML"
        desc = strip_loc(c.findtext("desc"))
        if path in pairs_sprites:
            cards_list.append({"id": cid, "type": tp, "chef": chef, "sprite": path, "desc": desc})

    card_backs = []
    for b in xml_map["UI/CONCENTRATION/CARDBACKS.XML"].findall("Back"):
        bp = (b.findtext("buttonpath") or "").strip().replace("\\", "/").upper()
        ip = (b.findtext("imagepath") or "").strip().replace("\\", "/").upper()
        pp = (b.findtext("progpath") or "").strip().replace("\\", "/").upper()
        mp = (b.findtext("moviepath") or "").strip().replace("\\", "/").upper()
        card_backs.append({
            "button": bp if bp in pairs_sprites else "",
            "image": ip if ip in pairs_sprites else "",
            "prog": pp if pp in pairs_sprites else "",
            "movie": mp,
            "desc": strip_loc(b.findtext("desc")),
        })

    # Ranks & Game config
    ranks_xml = xml_map["UI/CONCENTRATION/RANKS.XML"]
    ranks_data = {
        "titles": [strip_loc(r.findtext("title")) for r in ranks_xml.findall("RankNames/rank")],
        "timeBonus": [
            {
                "floor": int(t.findtext("floor")),
                "ceil": int(t.findtext("ceil")),
                "advanced": int(t.findtext("advanced")),
                "intermediate": int(t.findtext("intermediate")),
            }
            for t in ranks_xml.findall("TimeBonus/timerank")
        ],
        "flipBonus": [
            {
                "mult": float(f.findtext("multiplier")),
                "advanced": int(f.findtext("advanced")),
                "intermediate": int(f.findtext("intermediate")),
                "beginner": int(f.findtext("beginner")),
            }
            for f in ranks_xml.findall("FlipBonus/fliprank")
        ],
    }

    cg_xml = xml_map["UI/CONCENTRATION/CONCENTRATIONGAME.XML"]
    diff_cfg = {}
    for mode in ("Beginner", "Intermediate", "Advanced"):
        mel = cg_xml.find(f"DifficultyModes/{mode}")
        levels = []
        for lv in mel.findall("Levels/Level"):
            levels.append({
                "totalTime": int(lv.findtext("TotalTime") or 0),
                "cardPairs": (lv.findtext("CardPairs") or "").strip(),
            })
        diff_cfg[mode.lower()] = {
            "cols": int(mel.findtext("NumCols") or 5),
            "rows": int(mel.findtext("NumRows") or 5),
            "xSpacing": int(mel.findtext("XSpacing") or 8),
            "ySpacing": int(mel.findtext("YSpacing") or 8),
            "startTokens": int(mel.findtext("NumStartTokens") or 0),
            "numTricky": int(mel.findtext("NumTricky") or 0),
            "numSuperTricky": int(mel.findtext("NumSuperTricky") or 0),
            "levels": levels,
        }

    pairs_movies = {}
    for mkey in (
        "UI/CONCENTRATION/PRO_ENTER.XML",
        "UI/CONCENTRATION/PRO_IDLE.XML",
        "UI/CONCENTRATION/PRO_TALKING.XML",
        "UI/CONCENTRATION/PRO_WIN.XML",
        "UI/CONCENTRATION/PRO_LOSE.XML",
        "UI/CONCENTRATION/PRO_EXIT.XML",
        "UI/CONCENTRATION/FIREWORKS.XML",
        "UI/CONCENTRATION/SNEAKMOVIE.XML",
        "UI/CONCENTRATION/TILE_POWERUP.XML",
    ):
        if mkey in xml_map:
            pairs_movies[mkey] = parse_movie(xml_map[mkey], pairs_sprites, xml_map)

    pairs_tips = {
        t.findtext("Id"): {
            "title": strip_loc(t.findtext("Title")),
            "msg": strip_loc(t.findtext("Message")),
        }
        for t in xml_map["UI/CONCENTRATION/TIPS.XML"].findall("Tip")
        if t.findtext("Id") and not t.findtext("Id").startswith("Pin")
    }

    (DATA_DIR / "pairs.json").write_text(json.dumps({
        "sprites": pairs_sprites,
        "cards": cards_list,
        "cardBacks": card_backs,
        "ranks": ranks_data,
        "modes": diff_cfg,
        "movies": pairs_movies,
        "tips": pairs_tips,
    }, separators=(",", ":")))

    # 8. Build cakes.json
    cakes_sprites = {}
    for k in xml_map:
        if k.startswith("UI/COMFYCAKES/"):
            sp = parse_sprite(xml_map[k])
            if sp:
                cakes_sprites[k] = sp

    vars_xml = xml_map["COMFYCAKESVARS.XML"]
    cake_vars = {c.tag: c.text.strip() for c in vars_xml if c.text}

    layers_xml = xml_map["UI/COMFYCAKES/LAYERS.XML"]
    layer_defs = []
    for lay in layers_xml.findall("Layer"):
        shapes = lay.findall("Shape")
        if shapes:
            layer_defs.append([
                {
                    "delta": int(s.findtext("Delta") or 0),
                    "sprite": (s.findtext("Sprite") or "").strip().replace("\\", "/").upper(),
                }
                for s in shapes
            ])
        else:
            layer_defs.append([{
                "delta": int(lay.findtext("Delta") or 0),
                "sprite": (lay.findtext("Sprite") or "").strip().replace("\\", "/").upper(),
            }])

    glaze_xml = xml_map["UI/COMFYCAKES/GLAZELAYERS.XML"]
    glaze_defs = [
        [
            {
                "delta": int(s.findtext("Delta") or 0),
                "sprite": (s.findtext("Sprite") or "").strip().replace("\\", "/").upper(),
            }
            for s in lay.findall("Shape")
        ]
        for lay in glaze_xml.findall("Layer")
    ]

    dec_xml = xml_map["UI/COMFYCAKES/DECORATIONCOORDINATES.XML"]
    dec_coords = {}
    for shape_el in dec_xml:
        shape_name = shape_el.tag.lower()
        dec_coords[shape_name] = {}
        for orient in shape_el:
            pts = []
            for pt in orient:
                pts.append({"x": int(pt.findtext("X") or 0), "y": int(pt.findtext("Y") or 0)})
            dec_coords[shape_name][orient.tag.lower()] = pts

    tool_names = [
        "UI/COMFYCAKES/TOOLS/CAKEPANTOOL.XML",
        "UI/COMFYCAKES/TOOLS/BATTERTOOL.XML",
        "UI/COMFYCAKES/TOOLS/FILLINGTOOL.XML",
        "UI/COMFYCAKES/TOOLS/ICINGTOOL.XML",
        "UI/COMFYCAKES/TOOLS/DECORATIONTOOL.XML",
        "UI/COMFYCAKES/TOOLS/FINALTOUCHTOOL.XML",
    ]
    tools_cfg = []
    for tpath in tool_names:
        tel = xml_map[tpath]
        btns = []
        for b in tel.findall("Array/ButtonTool"):
            bxml = (b.findtext("Desc/Button") or "").strip().replace("\\", "/").upper()
            btns.append({
                "name": b.attrib.get("Name", ""),
                "x": int(b.findtext("X") or 0),
                "y": int(b.findtext("Y") or 0),
                "type": int(b.findtext("Desc/Type") or 0),
                "sprite": bxml,
                "label": strip_loc(xml_map[bxml].findtext("AccessName")) if bxml in xml_map else "",
            })
        tools_cfg.append({"path": tpath, "buttons": btns})

    chef_movies = {}
    for mkey in (
        "UI/COMFYCAKES/CHEF/CHEFENTERMOVIE.XML",
        "UI/COMFYCAKES/CHEF/CHEFIDLEMOVIE.XML",
        "UI/COMFYCAKES/CHEF/CHEFTALKMOVIE.XML",
        "UI/COMFYCAKES/CHEF/CHEFWINMOVIE.XML",
        "UI/COMFYCAKES/CHEF/CHEFLOSEMOVIE.XML",
        "UI/COMFYCAKES/CHEF/CHEFLEAVEMOVIE.XML",
    ):
        chef_movies[mkey] = parse_movie(xml_map[mkey], cakes_sprites, xml_map)

    cakes_tips = {
        t.findtext("Id"): {
            "title": strip_loc(t.findtext("Title")),
            "msg": strip_loc(t.findtext("Message")),
        }
        for t in xml_map["UI/COMFYCAKES/COMFYCAKESTIPS.XML"].findall("Tip")
        if t.findtext("Id") and not t.findtext("Id").startswith("Pin")
    }

    (DATA_DIR / "cakes.json").write_text(json.dumps({
        "sprites": cakes_sprites,
        "vars": cake_vars,
        "layers": layer_defs,
        "glazeLayers": glaze_defs,
        "decCoords": dec_coords,
        "tools": tools_cfg,
        "movies": chef_movies,
        "tips": cakes_tips,
    }, separators=(",", ":")))

    # 9. Build shop.json
    shop_sprites = {}
    for k in xml_map:
        if k.startswith("UI/BUILDAPURBLE/"):
            sp = parse_sprite(xml_map[k])
            if sp:
                shop_sprites[k] = sp
    # Add sparkle sprites used in WIN_ANIMATION
    for extra in ("UI/CONCENTRATION/SPARKLESPRITE.XML", "UI/CONCENTRATION/SPARKLESPRITE_Y.XML"):
        collect_sprite(extra, shop_sprites, xml_map)

    const_xml = xml_map["UI/BUILDAPURBLE/CONSTANTS.XML"]
    shop_consts = {c.tag: int(c.text) for c in const_xml if c.text and c.text.strip().isdigit()}

    cab_xml = xml_map["UI/BUILDAPURBLE/CABINET/CABINET.XML"]
    stones = []
    for ns in cab_xml.findall("NodeSprite"):
        stones.append({
            "name": ns.attrib.get("Name", ""),
            "x": int(ns.findtext("X") or 0),
            "y": int(ns.findtext("Y") or 0),
            "sprite": (ns.findtext("Desc/Sprite") or "").strip().replace("\\", "/").upper(),
        })
    shelves = []
    for sh in cab_xml.findall("Shelf"):
        items = {}
        for it in sh.find("Desc/ItemList"):
            items[it.tag] = int(it.text or 0)
        shelves.append({
            "name": sh.attrib.get("Name", ""),
            "x": int(sh.findtext("X") or 0),
            "y": int(sh.findtext("Y") or 0),
            "itemsY": int(sh.findtext("Desc/ItemsY") or 0),
            "sprite": (sh.findtext("Desc/Sprite") or "").strip().replace("\\", "/").upper(),
            "items": items,
        })
    feat_btns = {}
    for fb in cab_xml.findall("FaceFeatureButton"):
        fname = fb.attrib.get("Name", "")
        feat_btns[fname] = {
            "x": int(fb.findtext("X") or 0),
            "y": int(fb.findtext("Y") or 0),
            "cbx": int(fb.findtext("CheckBoxX") or 0),
            "cby": int(fb.findtext("CheckBoxY") or 0),
            "button": (fb.findtext("Desc/Button") or "").strip().replace("\\", "/").upper(),
            "glow": (fb.findtext("Desc/Sprite") or "").strip().replace("\\", "/").upper(),
        }

    templates = []
    for idx in (1, 2, 4, 5, 7, 8):
        txml = xml_map[f"UI/BUILDAPURBLE/PURBLEFACETEMPLATE{idx}.XML"]
        feats = {}
        body_el = txml.find("Features/Body")
        mystery_el = txml.find("MysteryHead")
        body_info = {
            "x": int(body_el.findtext("X") or 0),
            "y": int(body_el.findtext("Y") or 0),
            "stageX": int(body_el.findtext("StageX") or 0),
            "stageY": int(body_el.findtext("StageY") or 0),
            "sprite": (body_el.findtext("Desc/Sprite") or "").strip().replace("\\", "/").upper(),
            "mysteryX": int(mystery_el.findtext("X") or 0),
            "mysteryY": int(mystery_el.findtext("Y") or 0),
            "mysterySprite": (mystery_el.findtext("Desc/Sprite") or "").strip().replace("\\", "/").upper(),
        }
        for fel in txml.find("Features"):
            if fel.tag == "Body":
                continue
            feats[fel.tag] = {
                "x": int(fel.findtext("X") or 0),
                "y": int(fel.findtext("Y") or 0),
                "sprite": (fel.findtext("Desc/Sprite") or "").strip().replace("\\", "/").upper(),
                "icon": (fel.findtext("Desc/IconSprite") or "").strip().replace("\\", "/").upper(),
                "sound": int(fel.findtext("Desc/SoundID") or 0),
            }
        templates.append({"id": idx, "body": body_info, "features": feats})

    win_movie = parse_movie(xml_map["UI/BUILDAPURBLE/WIN_ANIMATION.XML"], shop_sprites, xml_map)
    shop_tips = {
        t.findtext("Id"): {
            "title": strip_loc(t.findtext("Title")),
            "msg": strip_loc(t.findtext("Message")),
        }
        for t in xml_map["UI/BUILDAPURBLE/TIPS.XML"].findall("Tip")
        if t.findtext("Id") and not t.findtext("Id").startswith("Pin")
    }

    (DATA_DIR / "shop.json").write_text(json.dumps({
        "sprites": shop_sprites,
        "constants": shop_consts,
        "cabinet": {"stones": stones, "shelves": shelves, "buttons": feat_btns},
        "templates": templates,
        "winMovie": win_movie,
        "tips": shop_tips,
    }, separators=(",", ":")))

    # Print final summary
    total = sum(p.stat().st_size for p in ASSETS.rglob("*") if p.is_file())
    print(f"Extraction complete! Total purble-assets size: {total / 1024 / 1024:.2f} MB")
    for sub in ("sheets", "bg", "sfx", "data"):
        sz = sum(p.stat().st_size for p in (ASSETS / sub).rglob("*") if p.is_file())
        cnt = sum(1 for p in (ASSETS / sub).rglob("*") if p.is_file())
        print(f"  {sub:8s}: {cnt:3d} files, {sz / 1024 / 1024:5.2f} MB")


if __name__ == "__main__":
    main()
