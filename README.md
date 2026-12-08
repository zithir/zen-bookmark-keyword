# Bookmark Keyword Field (Zen mod)

Shows Zen/Firefox's built-in (but hidden) **Keyword** field in every bookmark UI:

- Add bookmark dialog (star button / `Ctrl+D`)
- Edit bookmark dialog and star popup
- Bookmarks sidebar / Library "Properties" dialogs

So you can set or change a bookmark's address-bar keyword (Vivaldi's
"bookmark nickname") at the moment you save the bookmark — no separate trip
to `about:config`-land or the Library.

It also makes keywords **suggest as you type** in the address bar, like
Vivaldi aliases. Zen on its own only reacts once the whole keyword is typed.

| You type | Address bar | Enter |
| --- | --- | --- |
| `gi` (keyword `gh-issues` exists) | completes to `gh-issues`, bookmark is the top row | opens the bookmark |
| `gi` then Backspace | keeps `gi`, bookmark listed below the search row | searches `gi` |
| `tili` (keywords `az-tili-dev`, `dev-tili`) | matching keywords listed below the top row | default behaviour (pick a row with ↓) |
| `wi` (search keyword `wiki` → `…?q=%s`) | completes to `wiki ` — press → and type your query | opens the page with an empty query |
| exact keyword `gh` / `wiki foo` | unchanged, Zen's built-in handling | unchanged |

Matches are ranked by how often you visit the bookmark (frecency).

## How it works

Nothing is reimplemented. Zen's `bookmarkProperties.xhtml` contains a fully
wired-up keyword row (`editBMPanel_keywordField`), and `editBookmark.js`
already loads, tracks and saves keyword values. The dialogs simply pass
`"keyword"` in their `hiddenRows` list, which hides the row. This mod removes
that single entry at two choke points:

1. `gEditItemOverlay.initPanel` (per window — star popup)
2. `PlacesUIUtils.showBookmarkDialog` (per dialog open — race-free)

The field only appears for bookmarks (not folders / multi-select), the dialog
grows automatically (the dialog has a MutationObserver that resizes on row
unhide), and the existing keyword is pre-filled when editing.

### Keyword suggestion settings (`about:config`, all optional)

| Pref | Default | Meaning |
| --- | --- | --- |
| `zen-bookmark-keyword.suggest.enabled` | `true` | turn suggestions off/on |
| `zen-bookmark-keyword.suggest.autofill` | `true` | inline-complete the best prefix match and make Enter open it; `false` = only list rows |
| `zen-bookmark-keyword.suggest.max-results` | `5` | how many keyword rows to show |
| `zen-bookmark-keyword.suggest.min-chars` | `1` | characters to type before matching starts |
| `zen-bookmark-keyword.suggest.word-match` | `true` | also match words inside keywords (split on `-` `_` `.`) |

Changes apply to the next keystroke, no restart needed.

## How the suggestions work

`keyword-suggest.sys.mjs` is a Sine background module (loaded once per
session). It registers an address-bar provider with Zen's urlbar
`ProvidersManager`, the same way Zen registers its own providers. The
provider looks up `moz_keywords` in the Places database and returns
the best prefix match as an autofill "heuristic" result in the same
priority slot as Zen's built-in exact-keyword result. That slot ranks above
domain autofill and the "Search with…" row, so it's what Enter picks.

## Install (with Sine)

1. Install [Sine](https://github.com/CosmoCreeper/Sine) (community mod manager
   for Zen — runs JS mods).
2. Zen Settings → Sine: allow JavaScript mods from unofficial sources
   (`sine.allow-unsafe-js`).
3. In Sine's mod installer, add this repository:
   `zithir/zen-bookmark-keyword` — and install it.
4. Restart Zen.

## Try the suggestions without installing

Paste `console-test-suggest.js` into the Browser Console (`Cmd+Shift+J`,
needs `devtools.chrome.enabled = true`). It registers the same provider into
the running browser until restart. Re-pasting replaces it.

## Verify

Press `Ctrl+D` on any page: the dialog now has a **Keyword** field between the
Tags row and the buttons. Type one, Save, then type the keyword in the
address bar.

## Uninstall

Turn the mod off in Sine and restart Zen. The mod only wraps two functions and
registers one address-bar provider at runtime. It only reads your places
database and never writes to it.
