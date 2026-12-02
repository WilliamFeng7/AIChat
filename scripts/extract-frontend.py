#!/usr/bin/env python3
"""Extract the ChatGPT page skeleton from the saved snapshot and build public/index.html.
Strips all scripts, private conversation content, and chatgpt.com links."""
import re, shutil, sys
from pathlib import Path
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent          # nextchat/
SNAP = ROOT.parent / "saved-page" / "chatgpt.html"
SNAP_FILES = ROOT.parent / "saved-page" / "chatgpt_files"
PUB = ROOT / "public"

SVG = {
    "sidebar": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg>',
    "edit": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    "settings": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon" aria-hidden="true"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
}

def main():
    soup = BeautifulSoup(SNAP.read_text(encoding="utf-8"), "html.parser")

    # ---------------- Sidebar ----------------
    sb = soup.find(id="stage-slideover-sidebar")
    sb.attrs.pop("style", None)
    sb["id"] = "sidebar"
    sb["class"] = [c for c in sb.get("class", []) if c != "max-md:hidden"]  # we control visibility
    # remove collapsed rail
    tiny = sb.find(id="stage-sidebar-tiny-bar")
    if tiny: tiny.decompose()

    nav = sb.find("nav", attrs={"aria-label": "Chat history"})
    kids = nav.find_all(recursive=False)
    new_chat_sec = kids[2]
    history_sec = kids[9]
    # remove unwanted children (Library/Projects/Scheduled/Plugins/More/Pinned)
    for i in (3, 4, 5, 6, 7, 8):
        kids[i].decompose()
    # clean "New chat" item: make it a button with our icon/text
    nc_a = new_chat_sec.find("a")
    nc_a.name = "button"
    nc_a.attrs = {"id": "new-chat-btn", "type": "button", "class": nc_a.get("class", [])}
    for sp in nc_a.find_all("svg"):
        sp.decompose()
    for sp in nc_a.find_all("span", class_="sr-only"):
        sp.decompose()
    # icon holder
    icon_holder = nc_a.find("div", class_=lambda c: c and "justify-center" in " ".join(c) if isinstance(c, list) else c and "justify-center" in c)
    if icon_holder:
        icon_holder.clear()
        icon_holder.append(BeautifulSoup(SVG["edit"], "html.parser"))
    # label: append text node in the grow div if exists else append span
    label_div = nc_a.find("div", class_=lambda c: c and "grow" in (c if isinstance(c, list) else [c]))
    if label_div: label_div.decompose()
    nc_a.append(BeautifulSoup('<span class="flex min-w-0 grow items-center gap-2.5 truncate">新聊天</span>', "html.parser"))

    hist = history_sec.find(id="history")
    hist.clear()
    hist.append(BeautifulSoup('<ul id="history-list" class="m-0 list-none p-0"></ul>', "html.parser"))
    # translate section header text
    hdr = history_sec.find(class_=lambda c: c and "sidebar-expando-section-header" in " ".join(c) if isinstance(c, list) else c and "sidebar-expando-section-header" in c)
    if hdr:
        for t in hdr.find_all(string=re.compile("Recents")):
            t.replace_with("最近")

    # header logo: strip link attrs, translate sr-only
    logo_btn = kids[0].find(["a", "button"])
    if logo_btn:
        if logo_btn.name == "a":
            logo_btn.name = "button"
            logo_btn.attrs = {"type": "button", "class": logo_btn.get("class", []), "id": "logo-btn"}
        for s in logo_btn.find_all(string=re.compile("ChatGPT")):
            s.replace_with("ChatGPT")

    # account footer (sibling of nav inside sidebar pane)
    pane = nav.parent
    for div in pane.find_all("div", recursive=False):
        if div.find(attrs={"aria-label": re.compile("account", re.I)}):
            acc = div.find(attrs={"aria-label": re.compile("account", re.I)})
            acc.name = "button"
            acc.attrs = {"id": "settings-btn", "type": "button", "class": acc.get("class", [])}
            for img in acc.find_all("img"):
                img.decompose()
            for t in acc.find_all(string=re.compile("Personal")):
                t.replace_with("本地账户")
            # replace first text node (user name)
            texts = [t for t in acc.find_all(string=True) if t.strip()]
            if texts:
                texts[0].replace_with("用户")

    # ---------------- Main (fresh parse; earlier decompose() corrupts traversal) ----------------
    soup2 = BeautifulSoup(SNAP.read_text(encoding="utf-8"), "html.parser")
    thread = soup2.find(id="thread")
    composer_parent = thread.find(class_=lambda c: c and "composer-parent" in c)
    # messages scroll container = grandparent of a conversation turn
    turn = thread.find(attrs={"data-testid": re.compile("^conversation-turn")})
    msg_container = turn.parent.parent
    msg_container.clear()
    msg_container["id"] = "messages"

    # empty state inserted before messages' parent scroller content
    empty = BeautifulSoup(
        '<div id="empty-state" class="flex h-full w-full items-center justify-center">'
        '<div class="text-center px-4">'
        '<h1 class="text-3xl font-semibold text-token-text-primary mb-2">有什么可以帮忙的？</h1>'
        '<p class="text-token-text-secondary text-sm">在下方输入消息，开始与助手对话</p>'
        '</div></div>', "html.parser")
    msg_container.append(empty)

    # thread bottom: composer
    tb = thread.find(id="thread-bottom-container")
    form = tb.find("form")
    form["id"] = "composer-form"
    # remove hidden file input + popovers
    for el in form.find_all("div", class_="hidden"):
        el.decompose()
    for el in form.find_all(attrs={"popover": True}):
        el.decompose()
    body = form.find(attrs={"data-composer-body": True})
    for ch in list(body.find_all(recursive=False)):
        ga = ch.get("data-composer-transition-slot") or ""
        area = ""
        for cls in ch.get("class", []):
            m = re.search(r"\[grid-area:(\w+)\]", cls)
            if m: area = m.group(1)
        if "primary" in area or "[grid-area:primary]" in " ".join(ch.get("class", [])):
            continue  # keep textarea area
        ch.decompose()
    # textarea: clear content, Chinese placeholder
    pt = form.find(id="prompt-textarea")
    pt.clear()
    pt.append(BeautifulSoup('<p class="placeholder" data-empty-paragraph="true" data-placeholder="询问任何问题"><br class="ProseMirror-trailingBreak"/></p>', "html.parser"))
    # trailing send button
    send = BeautifulSoup(
        '<div class="flex items-center gap-1" style="grid-area:trailing">'
        '<button id="send-btn" type="submit" aria-label="发送" disabled '
        'class="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white transition-opacity hover:opacity-80 disabled:pointer-events-none disabled:opacity-30 dark:bg-white dark:text-black">'
        '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>'
        '</button>'
        '<button id="stop-btn" type="button" aria-label="停止生成" hidden '
        'class="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white hover:opacity-80 dark:bg-white dark:text-black">'
        '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>'
        '</button></div>', "html.parser")
    body.append(send)

    # disclaimer
    for t in tb.find_all(string=re.compile("make mistakes")):
        t.replace_with("ChatGPT 也可能会犯错。请核查重要信息。")

    # page header: rebuild contents (use soup2)
    header = soup2.find(id="page-header")
    header.clear()
    header.append(BeautifulSoup(f'''
      <div class="flex flex-1 items-center gap-1">
        <button id="sidebar-toggle" type="button" aria-label="切换侧边栏" class="flex h-9 w-9 items-center justify-center rounded-lg text-token-text-primary hover:bg-token-surface-hover">{SVG["sidebar"]}</button>
        <div class="relative">
          <select id="model-select" aria-label="选择模型" class="cursor-pointer appearance-none rounded-lg bg-transparent py-1.5 ps-2 pe-7 text-lg font-semibold text-token-text-primary hover:bg-token-surface-hover focus:outline-none"></select>
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-token-text-secondary"><path d="m6 9 6 6 6-6"/></svg>
        </div>
      </div>
      <div class="flex items-center gap-1">
        <button id="settings-btn-header" type="button" aria-label="设置" class="flex h-9 w-9 items-center justify-center rounded-lg text-token-text-primary hover:bg-token-surface-hover">{SVG["settings"]}</button>
      </div>''', "html.parser"))

    # ---------------- Assemble ----------------
    # main column = sibling of sidebar inside the flex row (from soup2, unmutated)
    sb2 = soup2.find(id="stage-slideover-sidebar")
    row2 = sb2.parent
    main_col = None
    for ch in row2.find_all(recursive=False):
        if ch is sb2:
            continue
        if ch.name == "main" or ch.find("main") is not None:
            main_col = ch
            break
    if main_col is not None and main_col.name == "div":
        classes = main_col.get("class", [])
        for extra in ("flex-1", "min-w-0"):
            if extra not in classes:
                classes.append(extra)
        main_col["class"] = classes

    # strip external links from kept fragments
    SPRITE_SVGS = {
        "sidebar": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg>',
        "sidebar-search": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
        "cross": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
        "chevron-down-sm": '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon"><path d="m6 9 6 6 6-6"/></svg>',
        "compose": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
        "dots-horizontal": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" class="icon"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
    }
    for frag in (sb, main_col):
        if frag is None:
            continue
        for use in frag.find_all("use"):
            href = use.get("href", "")
            sprite_id = href.split("#")[-1]
            svg = use.find_parent("svg")
            if sprite_id in SPRITE_SVGS and svg:
                svg.replace_with(BeautifulSoup(SPRITE_SVGS[sprite_id], "html.parser"))
            elif svg:
                svg.decompose()
        for a in frag.find_all("a", href=True):
            if a["href"].startswith("http"):
                del a["href"]
                a["class"] = (a.get("class") or []) + ["pointer-events-none"]

    css_links = "\n".join(
        f'  <link rel="stylesheet" href="/assets/css/{clean_name(f)}">' for f in CSS_FILES)

    head = f'''<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>ChatGPT</title>
<link rel="icon" href="/favicon.ico" sizes="any">
<style>@layer properties, theme, base, components, utilities;</style>
{css_links}
  <link rel="stylesheet" href="/assets/vendor/hljs-light.css" id="hljs-light">
  <link rel="stylesheet" href="/assets/vendor/hljs-dark.css" id="hljs-dark" disabled>
  <link rel="stylesheet" href="/assets/app.css">
</head>'''

    settings_modal = f'''
<div id="settings-modal" class="fixed inset-0 z-50 hidden items-center justify-center bg-black/50 p-4">
  <div class="w-full max-w-md rounded-2xl bg-token-main-surface-primary p-6 shadow-xl" role="dialog" aria-modal="true" aria-label="设置">
    <div class="mb-4 flex items-center justify-between">
      <h2 class="text-lg font-semibold text-token-text-primary">设置</h2>
      <button id="settings-close" type="button" aria-label="关闭" class="flex h-8 w-8 items-center justify-center rounded-lg text-token-text-secondary hover:bg-token-surface-hover">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
      </button>
    </div>
    <div class="mb-4">
      <label for="api-key-input" class="mb-1 block text-sm font-medium text-token-text-primary">API Key / 访问码</label>
      <input id="api-key-input" type="password" placeholder="sk-... 或访问码" autocomplete="off"
        class="w-full rounded-lg border border-token-border-medium bg-transparent px-3 py-2 text-sm text-token-text-primary focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20">
      <p class="mt-1 text-xs text-token-text-secondary">仅保存在本地浏览器。服务器已配置 OPENAI_API_KEY 且未设置访问码时可留空。</p>
      <p id="need-code-hint" class="mt-1 hidden text-xs font-medium text-red-500">服务器要求访问码，请填写后重试。</p>
    </div>
    <div class="mb-4">
      <label for="custom-model-input" class="mb-1 block text-sm font-medium text-token-text-primary">自定义模型名（可选）</label>
      <input id="custom-model-input" type="text" placeholder="例如 gpt-4o" autocomplete="off"
        class="w-full rounded-lg border border-token-border-medium bg-transparent px-3 py-2 text-sm text-token-text-primary focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20">
    </div>
    <div class="mb-6">
      <label for="theme-select" class="mb-1 block text-sm font-medium text-token-text-primary">主题</label>
      <select id="theme-select" class="w-full rounded-lg border border-token-border-medium bg-transparent px-3 py-2 text-sm text-token-text-primary focus:outline-none">
        <option value="system">跟随系统</option>
        <option value="dark">深色</option>
        <option value="light">浅色</option>
      </select>
    </div>
    <div class="flex justify-end gap-2">
      <button id="settings-save" type="button" class="rounded-lg bg-black px-4 py-2 text-sm font-medium text-white hover:opacity-85 dark:bg-white dark:text-black">保存</button>
    </div>
  </div>
</div>
<div id="toast" class="pointer-events-none fixed left-1/2 top-4 z-[60] hidden -translate-x-1/2 rounded-lg bg-black/85 px-4 py-2 text-sm text-white dark:bg-white/90 dark:text-black"></div>
<div id="sidebar-backdrop" class="fixed inset-0 z-30 hidden bg-black/40 md:hidden"></div>'''

    html = f'''<!DOCTYPE html>
<html lang="zh-CN" dir="ltr" class="light" style="color-scheme: light;">
{head}
<body class="">
<div id="app" class="flex h-svh w-screen flex-col pt-[env(safe-area-inset-top,0px)]">
  <div class="relative z-0 flex min-h-0 w-full flex-1">
    <div class="relative flex min-h-0 w-full min-w-0 flex-1">
{sb.prettify()}
{main_col.prettify() if main_col is not None else ""}
    </div>
  </div>
</div>
{settings_modal}
<script src="/assets/vendor/highlight.min.js"></script>
<script type="module" src="/assets/app.js"></script>
</body>
</html>'''
    (PUB / "index.html").write_text(html, encoding="utf-8")
    copy_assets()
    print("index.html written:", (PUB / "index.html").stat().st_size, "bytes")

def clean_name(f: str) -> str:
    return f.replace("(", "").replace(")", "")

CSS_FILES = [
    "root-nb4ajarv.css",
    "conversation-small-n2z5o5td.css",
    "conversation-small-n2z5o5td(1).css",
    "SmoothedMarkdown-3zguu66h.css",
    "CodeBlock-fbmkqa8y.css",
    "code-block-dop2czwo.css",
    "code-block-viewer-bb2wmqiy.css",
    "ansi-1f6vhsjh.css",
    "Button-ody2loy0.css",
    "Input-cmdkk215.css",
    "Textarea-kptmthkv.css",
    "Menu-crbasfev.css",
    "Popover-jjzuc9pc.css",
    "Select-bspt7hni.css",
    "Transition-pcqol8zr.css",
    "Checkbox-josddaz8.css",
    "RadioGroup-m8zapj2d.css",
    "SegmentedControl-gdirvv13.css",
    "Slider-kklwipbf.css",
    "Badge-igx3ea86.css",
    "TextLink-hyfuyd7n.css",
    "global-modals-dgfy4wm4.css",
]

def copy_assets():
    css_dir = PUB / "assets" / "css"
    css_dir.mkdir(parents=True, exist_ok=True)
    for f in CSS_FILES:
        src = SNAP_FILES / f
        if src.exists():
            shutil.copy(src, css_dir / f.replace("(", "").replace(")", ""))
        else:
            print("missing css:", f, file=sys.stderr)

if __name__ == "__main__":
    main()
