# Inline Insight Chrome (WIP)

Chrome MV3 extension prototype for context-aware, zero-input LLM lookup.

## What It Does

1. Select text on a normal web page.
2. Press `Ctrl` then click the floating `Ask AI` button.
3. The content script extracts nearby text as `Before / Selected / After`.
4. The background service worker calls an OpenAI-compatible chat endpoint.
5. The popup streams a short explanation first, then optional details.
6. You can ask a follow-up question from the bottom of the popup.

## Load Locally

1. Open `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select this folder: `inline_insight_chrome`.
5. Open extension options, choose a `Provider`, then configure `Model` and `API Key` if needed.
6. The options page derives `Model URL` from the selected provider and auto-refreshes model suggestions when possible.

## Current Scope

- Supports ordinary web pages with standard DOM selections.
- Response cache is local and keyed by model, endpoint, prompt, selected text, and extracted context.
- Popup details expand per label, so each answer section can be opened independently.

## Known MVP Limits

- Cross-origin iframes, browser PDF viewers, Google Docs, and complex Shadow DOM apps are not handled reliably.
- Context extraction uses block-level DOM heuristics, not full article readability analysis.
