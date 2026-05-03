(function initInlineInsightPrompts(global) {
  function buildInitialMessages(selectedText, context, settings) {
    const languageInstruction = formatTargetLanguageInstruction(settings.targetLanguage);
    return [
      {
        role: "system",
        content: (settings.systemPrompt || "").trim() || global.InlineInsightDefaults.SYSTEM_PROMPT
      },
      {
        role: "user",
        content: joinPromptSections([
          languageInstruction,
          formatQuestionDirections(settings.questionDirections),
          `Context:\n${context}`,
          `Selected text:\n${selectedText}`,
          languageInstruction
        ])
      }
    ];
  }

  function buildFollowUpMessages(question, selectedText, context, previousAnswer, settings) {
    const languageInstruction = formatTargetLanguageInstruction(settings.targetLanguage);
    return [
      {
        role: "system",
        content: global.InlineInsightDefaults.FOLLOW_UP_SYSTEM_PROMPT
      },
      {
        role: "user",
        content: joinPromptSections([
          languageInstruction,
          formatQuestionDirections(settings.questionDirections),
          `Context:\n${context}`,
          `Selected text:\n${selectedText}`,
          `Previous answer:\n${previousAnswer.trim()}`,
          `Question:\n${question}`,
          languageInstruction
        ])
      }
    ];
  }

  function formatTargetLanguageInstruction(targetLanguage) {
    const label = (targetLanguage || "").trim() || "the requested language";
    return [
      `TARGET LANGUAGE: ${label}`,
      `You must write the entire answer in ${label}.`,
      `Do not answer in the language of the selected text or context unless it is ${label}.`
    ].join("\n");
  }

  function formatQuestionDirections(questionDirections) {
    const directions = (questionDirections || []).map((item) => item.trim()).filter(Boolean);
    if (!directions.length) return "";
    return `Preferred question directions:\n${directions.map((item) => `- ${item}`).join("\n")}`;
  }

  function joinPromptSections(items) {
    return items.filter(Boolean).join("\n\n");
  }

  global.InlineInsightPrompts = {
    buildInitialMessages,
    buildFollowUpMessages
  };
})(globalThis);
