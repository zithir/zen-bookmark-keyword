/* Test patch for keyword suggestions — paste into Zen's Browser Console
   (Ctrl/Cmd+Shift+J; needs devtools.chrome.enabled = true).
   Registers the same address-bar provider as keyword-suggest.sys.mjs into the
   running browser. Re-pasting replaces it. Nothing persists after restart.
   Generated from keyword-suggest.sys.mjs (export line removed). */
(() => {
/* Bookmark Keyword Suggest — Sine background module (loaded once per session).
 *
 * Adds an address-bar provider that matches what you type against the
 * *beginning* of your bookmark keywords, Vivaldi-alias style:
 *
 *   keyword "gh" -> github.com, you type "g"
 *     - the address bar inline-completes to "gh" (completion selected)
 *     - the top row is the bookmark, so Enter opens github.com
 *     - other matching keywords are listed right below it
 *
 *   Press Backspace/Delete to drop the completion: the keyword then stays as
 *   a suggestion row, but Enter searches what you typed (same as Firefox's
 *   domain autofill).
 *
 *   Words inside keywords match too ("tili" finds "az-tili-dev", split on
 *   - _ . and space), but those are only listed as rows; inline completion
 *   and Enter are reserved for keywords that start with what you typed.
 *
 * Exact keywords ("gh", "wiki foo") keep using Zen's built-in handling.
 *
 * Preferences (about:config, all optional):
 *   zen-bookmark-keyword.suggest.enabled      bool  true
 *   zen-bookmark-keyword.suggest.autofill     bool  true   inline-complete + Enter navigates
 *   zen-bookmark-keyword.suggest.max-results  int   5      keyword rows shown
 *   zen-bookmark-keyword.suggest.word-match   bool  true   also match words inside keywords
 *   zen-bookmark-keyword.suggest.min-chars    int   1      chars before matching
 */

const PROVIDER_NAME = "ZenBookmarkKeywordPrefix";
const PREF_BRANCH = "zen-bookmark-keyword.suggest.";

function importFirst(urls) {
  let lastError;
  for (const url of urls) {
    try {
      return ChromeUtils.importESModule(url);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

function registerKeywordSuggest() {
  const { UrlbarProvider } = importFirst([
    "moz-src:///browser/components/urlbar/UrlbarUtils.sys.mjs",
    "resource:///modules/UrlbarUtils.sys.mjs",
  ]);
  const ProvidersModule = importFirst([
    "moz-src:///browser/components/urlbar/UrlbarProvidersManager.sys.mjs",
    "resource:///modules/UrlbarProvidersManager.sys.mjs",
  ]);
  const { UrlbarResult } = importFirst([
    "chrome://browser/content/urlbar/UrlbarResult.mjs",
    "moz-src:///browser/components/urlbar/UrlbarResult.sys.mjs",
  ]);
  const { UrlbarShared } = ChromeUtils.importESModule(
    "chrome://browser/content/urlbar/UrlbarShared.mjs"
  );
  const { PlacesUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PlacesUtils.sys.mjs"
  );
  const { KeywordUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/KeywordUtils.sys.mjs"
  );

  const getBool = (name, def) => Services.prefs.getBoolPref(PREF_BRANCH + name, def);
  const getInt = (name, def) => Services.prefs.getIntPref(PREF_BRANCH + name, def);

  const SQL = `
    SELECT k.keyword AS keyword,
           h.url AS url,
           k.post_data AS post_data,
           IFNULL(
             (SELECT b.title FROM moz_bookmarks b
               WHERE b.fk = h.id AND b.title IS NOT NULL AND b.title <> ''
               ORDER BY b.lastModified DESC LIMIT 1),
             h.title) AS title,
           k.keyword LIKE :prefix ESCAPE '/' AS is_prefix
      FROM moz_keywords k
      JOIN moz_places h ON h.id = k.place_id
     WHERE (k.keyword LIKE :prefix ESCAPE '/'
            OR (:wordMatch AND
                ' ' || replace(replace(replace(k.keyword, '-', ' '), '_', ' '), '.', ' ')
                  LIKE :word ESCAPE '/'))
       AND k.keyword <> :typed
     ORDER BY is_prefix DESC, h.frecency DESC, length(k.keyword) ASC, k.keyword ASC
     LIMIT :limit`;

  class KeywordPrefixProvider extends UrlbarProvider {
    get name() {
      return PROVIDER_NAME;
    }

    get type() {
      return UrlbarShared.PROVIDER_TYPE.HEURISTIC;
    }

    async isActive(queryContext) {
      if (!getBool("enabled", true)) {
        return false;
      }
      const { searchString, trimmedSearchString } = queryContext;
      return (
        !queryContext.searchMode &&
        (!queryContext.restrictSource ||
          queryContext.restrictSource == UrlbarShared.RESULT_SOURCE.BOOKMARKS) &&
        // A single word without surrounding spaces: "g", "gh", "wi"...
        searchString === trimmedSearchString &&
        !/\s/.test(trimmedSearchString) &&
        trimmedSearchString.length >= Math.max(1, getInt("min-chars", 1))
      );
    }

    async startQuery(queryContext, addCallback) {
      const instance = this.queryInstance;
      const typed = queryContext.trimmedLowerCaseSearchString;
      const maxResults = Math.max(1, getInt("max-results", 5));

      let rows;
      try {
        const db = await PlacesUtils.promiseLargeCacheDBConnection();
        // Escape LIKE wildcards ("/" is the ESCAPE char in the SQL above).
        const escaped = typed.replace(/[/%_]/g, "/$&");
        rows = await db.executeCached(SQL, {
          prefix: escaped + "%",
          word: "% " + escaped + "%",
          wordMatch: getBool("word-match", true) ? 1 : 0,
          typed,
          limit: maxResults,
        });
      } catch (e) {
        console.error(`[${PROVIDER_NAME}]`, e);
        return;
      }
      if (instance != this.queryInstance || !rows.length) {
        return;
      }

      // If the typed text is itself a keyword, Zen's built-in result handles
      // Enter; only list the longer matches below it.
      const isExactKeyword = !!(await PlacesUtils.keywords.fetch(typed));
      if (instance != this.queryInstance) {
        return;
      }

      // Enter navigates only together with inline completion, so you can
      // always see where Enter goes, and can cancel it with Backspace.
      const autofill =
        !isExactKeyword &&
        !!rows[0].getResultByName("is_prefix") &&
        getBool("autofill", true) &&
        queryContext.allowAutofill &&
        Services.prefs.getBoolPref("browser.urlbar.autoFill", true);

      for (const [index, row] of rows.entries()) {
        const keyword = row.getResultByName("keyword");
        const rawUrl = row.getResultByName("url");
        const rawPostData = row.getResultByName("post_data") || null;
        const bookmarkTitle = row.getResultByName("title");

        // Resolve %s placeholders with an empty term, exactly like Zen does
        // when you type a search keyword with nothing after it.
        let url, postData;
        try {
          [url, postData] = await KeywordUtils.parseUrlAndPostData(rawUrl, rawPostData, "");
        } catch (e) {
          continue;
        }
        const takesParam =
          /%s/i.test(rawUrl) || (rawPostData && /%s/i.test(unescape(rawPostData)));
        // Search keywords (with %s) complete to "wiki " so you can press →
        // and type the search terms straight away.
        const input = keyword + (takesParam ? " " : "");
        const title =
          (bookmarkTitle || UrlbarShared.prepareUrlForDisplay(url)) + `  (${keyword})`;

        const payload = {
          title,
          url,
          keyword,
          input,
          postData: postData || undefined,
          icon: UrlbarShared.getIconForUrl(rawUrl),
        };

        let result;
        if (index == 0 && autofill) {
          // Keep the user's casing for the typed part.
          const value =
            queryContext.searchString + input.substring(queryContext.searchString.length);
          result = new UrlbarResult({
            type: UrlbarShared.RESULT_TYPE.KEYWORD,
            source: UrlbarShared.RESULT_SOURCE.BOOKMARKS,
            heuristic: true,
            // Same priority slot as Zen's exact-keyword result, which ranks
            // above domain autofill and the "Search with ..." fallback.
            group: UrlbarShared.RESULT_GROUP.HEURISTIC_BOOKMARK_KEYWORD,
            autofill: {
              value,
              selectionStart: queryContext.searchString.length,
              selectionEnd: value.length,
              type: "keyword",
            },
            payload,
          });
        } else {
          result = new UrlbarResult({
            type: UrlbarShared.RESULT_TYPE.KEYWORD,
            source: UrlbarShared.RESULT_SOURCE.BOOKMARKS,
            // Directly below the top (Enter) row.
            suggestedIndex: autofill ? index : index + 1,
            payload,
          });
        }
        addCallback(this, result);
      }
    }
  }

  const manager =
    ProvidersModule.ProvidersManager?.getInstanceForSap?.("urlbar") ??
    ProvidersModule.UrlbarProvidersManager;
  if (!manager) {
    throw new Error(`[${PROVIDER_NAME}] urlbar providers manager not found`);
  }
  const existing = manager.getProvider(PROVIDER_NAME);
  if (existing) {
    manager.unregisterProvider(existing);
  }
  manager.registerProvider(new KeywordPrefixProvider());
  console.log(`[${PROVIDER_NAME}] registered`);
}

try {
  registerKeywordSuggest();
} catch (e) {
  console.error("[ZenBookmarkKeywordPrefix] failed to register", e);
}

})();
