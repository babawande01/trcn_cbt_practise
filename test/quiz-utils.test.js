import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createAttemptQuestions, formatTime, getExamSettings, getTopicQuestionCount, gradeAttempt } from "../src/quiz-utils.js";
import { questions } from "../src/questions.js";
import { topics } from "../src/topics.js";

test("the question bank has 50 complete questions across five populated topics and includes General", () => {
  assert.equal(questions.length, 50);
  assert.equal(new Set(questions.map((question) => question.id)).size, questions.length);
  assert.equal(topics.length, 11);
  assert.ok(topics.some((topic) => topic.id === "general" && topic.name === "General"));
  assert.equal(new Set(questions.map((question) => question.topic)).size, 5);
  for (const question of questions) {
    assert.ok(topics.some((topic) => topic.id === question.topic), `Unknown topic for ${question.id}`);
    assert.ok([4, 5].includes(question.options.length), `${question.id} should have four or five choices`);
    assert.ok(question.answer >= 0 && question.answer < question.options.length, `Invalid answer for ${question.id}`);
    assert.ok(question.explanation.length > 0, `Missing explanation for ${question.id}`);
  }
});

test("the five added topics have descriptions and are ready for questions", () => {
  const expectedDescriptions = {
    numeracy: "Test your mathematical and numerical reasoning skills",
    ict: "Assess your information and communication technology knowledge",
    safeguarding: "Evaluate your understanding of student safety and protection",
    literacy: "Practice your language and literacy comprehension",
    pedagogy: "Test your teaching methods and educational strategies",
  };

  for (const [topicId, description] of Object.entries(expectedDescriptions)) {
    const topic = topics.find((item) => item.id === topicId);
    assert.equal(topic?.description, description);
    assert.equal(getTopicQuestionCount(topicId, questions), 0);
  }
});

test("the Supabase seed includes every question in the private-to-anonymous bank", () => {
  const seedPath = fileURLToPath(new URL("../supabase/seed.sql", import.meta.url));
  const seed = readFileSync(seedPath, "utf8");
  const seededIds = [...seed.matchAll(/^\s+\('([^']+)'/gm)].map((match) => match[1]);
  assert.equal(seededIds.length, questions.length);
  assert.deepEqual(new Set(seededIds), new Set(questions.map((question) => question.id)));
});

test("attempt creation filters by topic and respects the selected question count", () => {
  assert.equal(getTopicQuestionCount("all", questions), 50);
  assert.equal(getTopicQuestionCount("assessment", questions), 10);
  assert.equal(createAttemptQuestions({ topicId: "assessment", count: 20, random: () => 0, questionBank: questions }).length, 10);
  assert.equal(createAttemptQuestions({ topicId: "all", count: 20, random: () => 0, questionBank: questions }).length, 20);
  assert.ok(createAttemptQuestions({ topicId: "psychology", count: 10, questionBank: questions }).every((question) => question.topic === "psychology"));
});

test("mixed-topic timed exams use 50 random questions and a one-hour timer", () => {
  assert.deepEqual(getExamSettings("all", 60), { questionCount: 50, durationSeconds: 3600 });
  assert.deepEqual(getExamSettings("all", 50), { questionCount: 50, durationSeconds: 3600 });
});

test("topic-specific timed exams use all available questions at 72 seconds each", () => {
  assert.deepEqual(getExamSettings("assessment", 10), { questionCount: 10, durationSeconds: 720 });
});

test("archived questions are excluded from new learner attempts", () => {
  const bank = questions.map((question, index) => ({ ...question, is_active: index !== 0 }));
  assert.equal(getTopicQuestionCount("all", bank), questions.length - 1);
  assert.ok(createAttemptQuestions({ count: questions.length, questionBank: bank }).every((question) => question.is_active));
});

test("the General topic can receive imported questions without allowing empty exams", () => {
  assert.equal(getTopicQuestionCount("general", questions), 0);
  assert.deepEqual(createAttemptQuestions({ topicId: "general", questionBank: questions }), []);
  const generalQuestion = { ...questions[0], id: "general-1", topic: "general" };
  assert.equal(getTopicQuestionCount("general", [...questions, generalQuestion]), 1);
});

test("admin policies separate role assignment from learner-facing access", () => {
  const schemaPath = fileURLToPath(new URL("../supabase/schema.sql", import.meta.url));
  const schema = readFileSync(schemaPath, "utf8");
  assert.match(schema, /alter table public\.user_roles enable row level security/i);
  assert.match(schema, /jsonb_array_length\(options\) in \(4, 5\)/i);
  assert.match(schema, /answer < jsonb_array_length\(options\)/i);
  assert.match(schema, /create policy "Admins can manage questions"/i);
  assert.match(schema, /create policy "Admins can activate or deactivate learner accounts"/i);
  assert.match(schema, /grant update \(is_active\) on public\.learner_profiles to authenticated/i);
  assert.doesNotMatch(schema, /grant insert .*public\.user_roles/i);
});

test("grading counts correct answers by topic and handles unanswered questions", () => {
  const selected = questions.slice(0, 3);
  const result = gradeAttempt(selected, {
    [selected[0].id]: selected[0].answer,
    [selected[1].id]: (selected[1].answer + 1) % selected[1].options.length,
  });
  assert.equal(result.correct, 1);
  assert.equal(result.total, 3);
  assert.equal(result.percentage, 33);
  assert.equal(result.topicResults[0].correct, 1);
});

test("grading accepts option E for five-choice questions", () => {
  const fiveChoiceQuestion = {
    ...questions[0],
    id: "five-choice",
    options: [...questions[0].options, "A fifth distractor"],
    answer: 4,
  };
  const result = gradeAttempt([fiveChoiceQuestion], { [fiveChoiceQuestion.id]: 4 });

  assert.equal(result.correct, 1);
  assert.equal(result.percentage, 100);
});

test("timer formatting clamps negative values and formats minutes and seconds", () => {
  assert.equal(formatTime(3600), "60:00");
  assert.equal(formatTime(65), "01:05");
  assert.equal(formatTime(-2), "00:00");
});
