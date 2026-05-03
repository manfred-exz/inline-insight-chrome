(function initInlineInsightParser(global) {
  function parseInlineInsightSections(text) {
    const trimmed = (text || "").trim();
    if (!trimmed) return { briefItems: [], detailItems: [], detailMap: new Map(), raw: "" };

    const parsed = parseCompleteJson(trimmed) || parsePartialJson(trimmed);
    const briefItems = normalizeItems(parsed.brief);
    const detailItems = normalizeItems(parsed.details);
    const detailMap = new Map();

    for (const item of detailItems) {
      detailMap.set(item.label, item.content);
    }

    for (const item of detailItems) {
      if (!briefItems.some((brief) => brief.label === item.label)) {
        briefItems.push(item);
      }
    }

    return { briefItems, detailItems, detailMap, raw: trimmed };
  }

  function parseCompleteJson(text) {
    try {
      const value = JSON.parse(text);
      return {
        brief: Array.isArray(value.brief) ? value.brief : [],
        details: Array.isArray(value.details) ? value.details : []
      };
    } catch {
      return null;
    }
  }

  function parsePartialJson(text) {
    return {
      brief: extractArrayObjects(text, '"brief"'),
      details: extractArrayObjects(text, '"details"')
    };
  }

  function extractArrayObjects(text, key) {
    const keyIndex = text.indexOf(key);
    if (keyIndex < 0) return [];

    const openIndex = text.indexOf("[", keyIndex);
    if (openIndex < 0) return [];

    const objects = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let start = -1;

    for (let i = openIndex + 1; i < text.length; i += 1) {
      const char = text[i];

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }

      if (char === '"') {
        inString = true;
      } else if (char === "{") {
        if (depth === 0) start = i;
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
        if (depth === 0 && start >= 0) {
          const candidate = text.slice(start, i + 1);
          try {
            objects.push(JSON.parse(candidate));
          } catch {
            // Ignore incomplete streamed object.
          }
          start = -1;
        }
      } else if (char === "]" && depth === 0) {
        break;
      }
    }

    if (start >= 0) {
      const partial = parsePartialObject(text.slice(start));
      if (partial) objects.push(partial);
    }

    return objects;
  }

  function parsePartialObject(text) {
    const label = extractJsonStringValue(text, "label");
    const content = extractJsonStringValue(text, "content");
    if (!label || !content) return null;
    return { label, content };
  }

  function extractJsonStringValue(text, propertyName) {
    const key = `"${propertyName}"`;
    const keyIndex = text.indexOf(key);
    if (keyIndex < 0) return "";

    const colonIndex = text.indexOf(":", keyIndex + key.length);
    if (colonIndex < 0) return "";

    let quoteIndex = -1;
    for (let i = colonIndex + 1; i < text.length; i += 1) {
      if (/\s/.test(text[i])) continue;
      if (text[i] !== '"') return "";
      quoteIndex = i;
      break;
    }
    if (quoteIndex < 0) return "";

    let value = "";
    let escaped = false;
    for (let i = quoteIndex + 1; i < text.length; i += 1) {
      const char = text[i];
      if (escaped) {
        value += decodeEscapedChar(char);
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        return value;
      } else {
        value += char;
      }
    }

    return value;
  }

  function decodeEscapedChar(char) {
    if (char === "n") return "\n";
    if (char === "r") return "\r";
    if (char === "t") return "\t";
    return char;
  }

  function normalizeItems(items) {
    return (items || [])
      .map((item) => ({
        label: String(item && item.label ? item.label : "").trim(),
        content: String(item && item.content ? item.content : "").trim()
      }))
      .filter((item) => item.label && item.content);
  }

  global.InlineInsightParser = {
    parseInlineInsightSections
  };
})(globalThis);
