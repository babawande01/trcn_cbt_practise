import test from "node:test";
import assert from "node:assert/strict";
import {
  applyAiQuestionSuggestions,
  getImportQuestionIssue,
  getQuestionsNeedingAi,
  IMPORT_EXPLANATION_FALLBACK,
  parseQuestionText,
} from "../src/question-import-utils.js";

test("parses numbered questions with multiline choices, inline answers, and explanations", () => {
  const parsed = parseQuestionText(`1. Which classroom practice supports learning?
A. Giving clear feedback
B. Ignoring questions
C. Removing all activities
D. Avoiding lesson objectives
Answer: A
Explanation: Feedback helps learners improve.`);

  assert.equal(parsed.questions.length, 1);
  assert.deepEqual(parsed.questions[0].options, [
    "Giving clear feedback",
    "Ignoring questions",
    "Removing all activities",
    "Avoiding lesson objectives",
  ]);
  assert.equal(parsed.questions[0].answer, 0);
  assert.equal(parsed.questions[0].explanation, "Feedback helps learners improve.");
});

test("parses choices written on the same line and applies a trailing answer key", () => {
  const parsed = parseQuestionText(`1. A teacher plans a lesson. A. Set objectives B. Skip preparation C. Avoid assessment D. Ignore learners
2. Which method checks understanding? A. Observation B. Guessing C. Punishment D. Delay
Answer key: 1-A, 2. C`, "assessment");

  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.questions[0].prompt, "A teacher plans a lesson.");
  assert.equal(parsed.questions[0].answer, 0);
  assert.equal(parsed.questions[1].answer, 2);
  assert.ok(parsed.questions.every((question) => question.topic === "assessment"));
});

test("keeps questions with missing options or answers in review and reports skipped fragments", () => {
  const parsed = parseQuestionText(`Section 1
1. Select the correct action.
A. Prepare a lesson
B. Use a lesson plan
2. Not a complete question`);

  assert.equal(parsed.questions.length, 1);
  assert.equal(parsed.ignoredCount, 1);
  assert.equal(parsed.questions[0].answer, null);
  assert.match(getImportQuestionIssue(parsed.questions[0], parsed.questions, 0), /complete answer choices/);
});

test("parses A–E choices and recognizes E as the correct answer", () => {
  const parsed = parseQuestionText(`1. Which option is correct?
A. First
B. Second
C. Third
D. Fourth
E. Fifth
Correct answer: E
Explanation: The fifth option is supported by the source.`);

  assert.deepEqual(parsed.questions[0].options, ["First", "Second", "Third", "Fourth", "Fifth"]);
  assert.equal(parsed.questions[0].answer, 4);
  assert.equal(parsed.questions[0].explanation, "The fifth option is supported by the source.");
  assert.equal(getImportQuestionIssue(parsed.questions[0], parsed.questions, 0), "");
});

test("parses option E and answer E from inline questions and trailing answer keys", () => {
  const parsed = parseQuestionText(`1. Select the fifth option. A. One B. Two C. Three D. Four E. Five
Answer key: 1-E`);

  assert.deepEqual(parsed.questions[0].options, ["One", "Two", "Three", "Four", "Five"]);
  assert.equal(parsed.questions[0].answer, 4);
});

test("reports duplicated IDs before an import can be saved", () => {
  const question = {
    id: "pdf-1",
    topic: "professional",
    prompt: "Question?",
    options: ["One", "Two", "Three", "Four"],
    answer: 0,
  };

  assert.match(getImportQuestionIssue(question, [question, { ...question }], 0), /duplicated/);
  assert.equal(getImportQuestionIssue({ ...question, id: "pdf-2" }, [{ ...question, id: "pdf-2" }], 0), "");
});

test("AI suggestions fill missing fields but never overwrite answers or explanations already found", () => {
  const questions = [
    { id: "pdf-1", options: ["A", "B", "C", "D"], answer: null, explanation: IMPORT_EXPLANATION_FALLBACK },
    { id: "pdf-2", options: ["A", "B", "C", "D"], answer: 1, explanation: IMPORT_EXPLANATION_FALLBACK },
    { id: "pdf-3", options: ["A", "B", "C", "D"], answer: 2, explanation: "Source explanation." },
  ];
  const requested = getQuestionsNeedingAi(questions);
  assert.deepEqual(requested.map((question) => question.id), ["pdf-1", "pdf-2"]);

  const updated = applyAiQuestionSuggestions(questions, requested, [
    { id: "pdf-1", answerIndex: 3, explanation: "Choice D is correct because it meets the stated requirement." },
    { id: "pdf-2", answerIndex: 0, explanation: "The source answer B is preserved and is supported by the rule." },
  ]);
  assert.equal(updated[0].answer, 3);
  assert.match(updated[0].explanation, /Choice D/);
  assert.equal(updated[1].answer, 1);
  assert.match(updated[1].explanation, /source answer B/);
  assert.equal(updated[2].answer, 2);
  assert.equal(updated[2].explanation, "Source explanation.");
  assert.equal(updated[0].aiSuggested, true);
});

test("AI cannot silently fill an uncertain answer or accept malformed suggestions", () => {
  const question = { id: "pdf-uncertain", options: ["A", "B", "C", "D"], answer: null, explanation: IMPORT_EXPLANATION_FALLBACK };
  const [updated] = applyAiQuestionSuggestions([question], [question], [
    { id: question.id, answerIndex: null, explanation: "The choices do not establish a clear correct answer." },
  ]);

  assert.equal(updated.answer, null);
  assert.equal(updated.aiUncertain, true);
  assert.throws(() => applyAiQuestionSuggestions([question], [question], [
    { id: question.id, answerIndex: 4, explanation: "Invalid answer." },
  ]), /invalid answer choice/i);
  assert.throws(() => applyAiQuestionSuggestions([question], [question], []), /incomplete suggestion list/i);
});

test("AI suggestions can select E for five-choice questions but reject it for four-choice questions", () => {
  const question = {
    id: "pdf-five-choice",
    options: ["A", "B", "C", "D", "E"],
    answer: null,
    explanation: IMPORT_EXPLANATION_FALLBACK,
  };
  const [updated] = applyAiQuestionSuggestions([question], [question], [
    { id: question.id, answerIndex: 4, explanation: "The fifth choice matches the source." },
  ]);
  assert.equal(updated.answer, 4);

  const fourChoiceQuestion = { ...question, id: "pdf-four-choice", options: question.options.slice(0, 4) };
  assert.throws(() => applyAiQuestionSuggestions([fourChoiceQuestion], [fourChoiceQuestion], [
    { id: fourChoiceQuestion.id, answerIndex: 4, explanation: "There is no fifth choice." },
  ]), /invalid answer choice/i);
});
