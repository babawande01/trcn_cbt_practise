import { topics } from "./topics.js";

export const MIXED_EXAM_QUESTION_COUNT = 50;
export const MIXED_EXAM_DURATION_SECONDS = 60 * 60;
export const SECONDS_PER_TOPIC_EXAM_QUESTION = 72;

export function getTopicQuestionCount(topicId, questionBank) {
  return questionBank.filter((question) => question.is_active !== false && (topicId === "all" || question.topic === topicId)).length;
}

export function getExamSettings(topicId, availableCount) {
  const questionCount = topicId === "all"
    ? Math.min(MIXED_EXAM_QUESTION_COUNT, availableCount)
    : availableCount;
  const durationSeconds = topicId === "all"
    ? MIXED_EXAM_DURATION_SECONDS
    : questionCount * SECONDS_PER_TOPIC_EXAM_QUESTION;

  return { questionCount, durationSeconds };
}

export function createAttemptQuestions({ topicId = "all", count = 20, random = Math.random, questionBank = [] } = {}) {
  const pool = questionBank.filter((question) => question.is_active !== false && (topicId === "all" || question.topic === topicId));
  const shuffled = [...pool];

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }

  return shuffled.slice(0, Math.min(count, shuffled.length));
}

export function gradeAttempt(attemptQuestions, answers) {
  const topicResults = topics.map((topic) => {
    const topicQuestions = attemptQuestions.filter((question) => question.topic === topic.id);
    const correct = topicQuestions.filter((question) => answers[question.id] === question.answer).length;
    return { ...topic, total: topicQuestions.length, correct };
  }).filter((topic) => topic.total > 0);
  const correct = topicResults.reduce((total, topic) => total + topic.correct, 0);
  const total = attemptQuestions.length;

  return {
    correct,
    total,
    percentage: total === 0 ? 0 : Math.round((correct / total) * 100),
    topicResults,
  };
}

export function formatTime(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
