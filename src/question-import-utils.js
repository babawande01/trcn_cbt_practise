import { topics } from "./topics.js";

export const MAX_IMPORT_QUESTIONS = 250;
export const MAX_AI_SUGGESTION_BATCH = 10;
export const IMPORT_EXPLANATION_FALLBACK = "Imported from PDF; explanation not provided.";

const questionStartPattern = /^(?:q(?:uestion)?\s*)?(\d{1,4})\s*[.):]\s*(.*)$/i;
const parenthesizedQuestionPattern = /^\(\s*(\d{1,4})\s*\)\s*(.*)$/;
const choicePattern = /^\s*(?:\(([A-E])\)|([A-E])[.)])\s*(.*)$/i;
const answerPattern = /^\s*(?:the\s+)?(?:correct\s+(?:answer|option)|answer|ans|key)\b(?:\s+is|\s*[:=-]|\s+)\s*\(?([A-E])\)?(?:\s*(?:[-:.)]\s*|\s+)(.*))?\s*$/i;
const explanationPattern = /^\s*(?:explanation|rationale|reason)\s*[:=-]?\s*(.*)$/i;
const singleAnswerKeyPattern = /^\s*(?:q\s*)?(\d{1,4})\s*[).:-]\s*\(?([A-E])\)?\s*$/i;
const inlineChoicePattern = /(?:^|\s)(?:\(([A-E])\)|([A-E])[.)])\s+/gi;

function normalizeText(value) {
  return value.replace(/\s+/g, " ").trim();
}

function findQuestionStart(line) {
  const match = line.match(questionStartPattern) ?? line.match(parenthesizedQuestionPattern);
  return match ? { number: Number(match[1]), prompt: match[2] } : null;
}

function splitInlineChoices(line) {
  const markers = [...line.matchAll(inlineChoicePattern)];
  for (let start = 0; start < markers.length - 1; start += 1) {
    if ((markers[start][1] ?? markers[start][2]).toUpperCase() !== "A") continue;
    const choices = [];
    for (let index = start; index < markers.length; index += 1) {
      const label = (markers[index][1] ?? markers[index][2]).toUpperCase();
      if (label !== String.fromCharCode(65 + choices.length) || choices.length === 5) break;
      const contentStart = markers[index].index + markers[index][0].length;
      const contentEnd = markers[index + 1]?.index ?? line.length;
      choices.push({ label, text: line.slice(contentStart, contentEnd).trim() });
    }
    if (choices.length >= 2) {
      return {
        prompt: line.slice(0, markers[start].index).trim(),
        choices,
      };
    }
  }
  return null;
}

function answerKeyPairs(value) {
  const pairPattern = /(?:^|[\s,;])(?:q\s*)?(\d{1,4})\s*[).:-]?\s*\(?([A-E])\)?(?=$|[\s,;])/gi;
  return [...value.matchAll(pairPattern)].map((match) => [Number(match[1]), match[2].toUpperCase()]);
}

function createQuestionBlock(number) {
  return {
    number,
    prompt: [],
    choices: new Map(),
    lastChoice: null,
    answer: null,
    explanation: [],
    readingExplanation: false,
  };
}

function appendContinuation(block, text) {
  if (!text) return;
  if (block.readingExplanation) {
    block.explanation.push(text);
  } else if (block.lastChoice) {
    block.choices.set(block.lastChoice, `${block.choices.get(block.lastChoice)} ${text}`.trim());
  } else {
    block.prompt.push(text);
  }
}

function addChoice(block, label, text) {
  block.choices.set(label, [block.choices.get(label), text].filter(Boolean).join(" ").trim());
  block.lastChoice = label;
  block.readingExplanation = false;
}

function processQuestionLine(block, line) {
  const answerMatch = line.match(answerPattern);
  if (answerMatch) {
    block.answer = answerMatch[1].toUpperCase().charCodeAt(0) - 65;
    block.readingExplanation = true;
    if (answerMatch[2]) {
      block.explanation.push(answerMatch[2].trim());
    }
    block.lastChoice = null;
    return;
  }

  const explanationMatch = line.match(explanationPattern);
  if (explanationMatch) {
    block.readingExplanation = true;
    if (explanationMatch[1]) block.explanation.push(explanationMatch[1].trim());
    block.lastChoice = null;
    return;
  }

  const inlineChoices = splitInlineChoices(line);
  if (inlineChoices) {
    appendContinuation(block, inlineChoices.prompt);
    inlineChoices.choices.forEach(({ label, text }) => addChoice(block, label, text));
    return;
  }

  const choiceMatch = line.match(choicePattern);
  if (choiceMatch) {
    addChoice(block, (choiceMatch[1] ?? choiceMatch[2]).toUpperCase(), choiceMatch[3].trim());
    return;
  }

  appendContinuation(block, line.trim());
}

function finalizeQuestion(block, questions, ignored) {
  if (!block) return;
  if (block.choices.size < 2) {
    ignored.count += 1;
    return;
  }

  questions.push({
    id: "",
    sourceNumber: block.number,
    topic: topics[0].id,
    prompt: normalizeText(block.prompt.join(" ")),
    options: [...(block.choices.has("E") ? "ABCDE" : "ABCD")].map((label) => normalizeText(block.choices.get(label) ?? "")),
    answer: block.answer,
    explanation: normalizeText(block.explanation.join(" ")) || IMPORT_EXPLANATION_FALLBACK,
  });
}

export function parseQuestionText(text, defaultTopic = topics[0].id) {
  if (!topics.some((topic) => topic.id === defaultTopic)) {
    throw new Error("Choose a valid topic before importing questions.");
  }

  const answerKeys = new Map();
  const parsedQuestions = [];
  const ignored = { count: 0 };
  let current = null;

  const finishCurrent = () => {
    finalizeQuestion(current, parsedQuestions, ignored);
    current = null;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\u00a0/g, " ").trim();
    if (!line) continue;

    const singleAnswerKey = line.match(singleAnswerKeyPattern);
    if (singleAnswerKey) {
      answerKeys.set(Number(singleAnswerKey[1]), singleAnswerKey[2].toUpperCase().charCodeAt(0) - 65);
      continue;
    }

    const answerHeading = line.match(/^\s*(?:answer\s*key|answers(?:\s+key)?)\s*[:=-]?\s*(.*)$/i);
    if (answerHeading) {
      for (const [number, label] of answerKeyPairs(answerHeading[1])) {
        answerKeys.set(number, label.charCodeAt(0) - 65);
      }
      continue;
    }

    const questionStart = findQuestionStart(line);
    if (questionStart) {
      finishCurrent();
      current = createQuestionBlock(questionStart.number);
      if (questionStart.prompt) processQuestionLine(current, questionStart.prompt);
      continue;
    }

    if (!current) continue;
    processQuestionLine(current, line);
  }

  finishCurrent();

  const questions = parsedQuestions.map((question) => ({
    ...question,
    topic: defaultTopic,
    answer: answerKeys.get(question.sourceNumber) ?? question.answer,
  }));
  if (questions.length > MAX_IMPORT_QUESTIONS) {
    throw new Error(`This PDF contains more than ${MAX_IMPORT_QUESTIONS} detected questions. Split it into smaller files and import them separately.`);
  }

  return { questions, ignoredCount: ignored.count };
}

export function needsAiQuestionSuggestion(question) {
  return !question.aiAttempted
    && (question.answer === null || question.explanation === IMPORT_EXPLANATION_FALLBACK);
}

export function getQuestionsNeedingAi(questions) {
  return questions.filter(needsAiQuestionSuggestion);
}

export function applyAiQuestionSuggestions(questions, requestedQuestions, suggestions) {
  if (!Array.isArray(suggestions) || suggestions.length !== requestedQuestions.length) {
    throw new Error("Gemini returned an incomplete suggestion list.");
  }

  const requestedById = new Map(requestedQuestions.map((question) => [question.id, question]));
  const suggestionsById = new Map();
  for (const suggestion of suggestions) {
    if (!requestedById.has(suggestion.id) || suggestionsById.has(suggestion.id)) {
      throw new Error("Gemini returned an unexpected or duplicate question ID.");
    }
    const requestedQuestion = requestedById.get(suggestion.id);
    if (suggestion.answerIndex !== null && (
      !Number.isInteger(suggestion.answerIndex)
      || suggestion.answerIndex < 0
      || suggestion.answerIndex >= requestedQuestion.options.length
    )) {
      throw new Error("Gemini returned an invalid answer choice.");
    }
    if (typeof suggestion.explanation !== "string" || !suggestion.explanation.trim() || suggestion.explanation.trim().length > 500) {
      throw new Error("Gemini returned an invalid explanation.");
    }
    suggestionsById.set(suggestion.id, suggestion);
  }
  if (suggestionsById.size !== requestedById.size) {
    throw new Error("Gemini did not return suggestions for every requested question.");
  }

  return questions.map((question) => {
    const suggestion = suggestionsById.get(question.id);
    if (!suggestion) return question;
    return {
      ...question,
      answer: question.answer === null ? suggestion.answerIndex : question.answer,
      explanation: question.explanation === IMPORT_EXPLANATION_FALLBACK
        ? suggestion.explanation.trim()
        : question.explanation,
      aiAttempted: true,
      aiSuggested: true,
      aiUncertain: question.answer === null && suggestion.answerIndex === null,
    };
  });
}

export function getImportQuestionIssue(question, allQuestions, index) {
  if (!question.prompt.trim()) return `Question ${index + 1} needs question text.`;
  if (!Array.isArray(question.options) || ![4, 5].includes(question.options.length)
    || question.options.some((option) => !option.trim())) {
    return `Question ${index + 1} needs four or five complete answer choices.`;
  }
  if (!Number.isInteger(question.answer) || question.answer < 0 || question.answer >= question.options.length) {
    return `Question ${index + 1} needs a correct answer selected.`;
  }
  if (!topics.some((topic) => topic.id === question.topic)) return `Question ${index + 1} needs a valid topic.`;
  if (allQuestions.some((other, otherIndex) => otherIndex !== index && other.id === question.id)) {
    return `Question ID ${question.id} is duplicated in this import.`;
  }
  return "";
}
