// Checking and grading students' answers. Pure functions of plain quiz
// objects (`doc.toJSON()`), so they can be tested without a database.
import { isSurvey } from "./rules";

const MAX_TEXT = 1000;
// An open-ended answer is HTML from the student's rich text editor. It's
// stored as sent and sanitized wherever it's shown.
export const MAX_ANSWER_HTML = 20_000;

// Whether HTML has any text in it, unlike an emptied editor's "<p><br></p>".
export const hasText = (html: string) =>
  html.replace(/<[^>]*>/g, "").replace(/&nbsp;|\s/g, "") !== "";

// The answer if it fits the question, otherwise undefined: an existing choice
// for multiple choice, a boolean for true/false, non-blank text for a blank or
// an open-ended question.
export function validAnswer(question, answer) {
  switch (question.type) {
    case "MULTIPLE_CHOICE":
      return question.choices.some((c) => c._id === answer)
        ? answer
        : undefined;
    case "TRUE_FALSE":
      return typeof answer === "boolean" ? answer : undefined;
    case "FILL_IN_BLANK":
      return typeof answer === "string" && answer.trim()
        ? answer.slice(0, MAX_TEXT)
        : undefined;
    case "OPEN_ENDED":
      return typeof answer === "string" && hasText(answer)
        ? answer.slice(0, MAX_ANSWER_HTML)
        : undefined;
    default:
      return undefined;
  }
}

// Applies a student's new answers ({ question, answer }[]) on top of the saved
// ones. Unknown questions are ignored, and an invalid or blank answer clears
// that question's answer. With lockQuestionsAfterAnswering, a question that
// already has an answer keeps it.
export function mergeAnswers(quiz, saved, incoming) {
  const answers = new Map(saved.map((a) => [a.question, a.answer]));
  for (const { question: id, answer } of incoming ?? []) {
    const question = quiz.questions.find((q) => q._id === id);
    if (!question) continue;
    if (quiz.lockQuestionsAfterAnswering && answers.has(id)) continue;
    const valid = validAnswer(question, answer);
    if (valid === undefined) answers.delete(id);
    else answers.set(id, valid);
  }
  return [...answers].map(([question, answer]) => ({ question, answer }));
}

export function isCorrect(question, answer) {
  switch (question.type) {
    case "MULTIPLE_CHOICE":
      return question.choices.some((c) => c.correct && c._id === answer);
    case "TRUE_FALSE":
      return (
        typeof question.correctAnswer === "boolean" &&
        answer === question.correctAnswer
      );
    case "FILL_IN_BLANK": {
      if (typeof answer !== "string") return false;
      const normalize = (s: string) =>
        question.caseSensitive ? s.trim() : s.trim().toLowerCase();
      return question.possibleAnswers.some(
        (p) => normalize(p) === normalize(answer),
      );
    }
    default:
      return false;
  }
}

// Grades valid answers (see mergeAnswers) against the given quiz's questions.
// There's one entry per question, unanswered ones included.
// - Quizzes: a question earns its points when answered correctly. An answered
//   open-ended question gets no points until an instructor grades it.
// - Graded surveys: a question earns its points when answered at all.
// - Ungraded surveys: no points and no score.
// `points` starts as the automatic `autoPoints`; instructors can change it
// later (see applyGrades).
export function grade(quiz, answers) {
  const given = new Map(answers.map((a) => [a.question, a.answer]));
  const survey = isSurvey(quiz);
  const ungraded = quiz.quizType === "UNGRADED_SURVEY";
  const graded = quiz.questions.map((q) => {
    const answer = given.get(q._id);
    if (ungraded) return { question: q._id, answer };
    const answered = answer !== undefined;
    if (answered && !survey && q.type === "OPEN_ENDED") {
      return { question: q._id, answer };
    }
    const correct = survey ? undefined : answered && isCorrect(q, answer);
    const earned = (survey ? answered : correct) ? (q.points ?? 0) : 0;
    return { question: q._id, answer, correct, autoPoints: earned, points: earned };
  });
  return {
    answers: graded,
    maxScore: ungraded
      ? undefined
      : quiz.questions.reduce((sum, q) => sum + (q.points ?? 0), 0),
    ...totals(graded, ungraded),
  };
}

// The score so far, and whether any answer still awaits grading.
export function totals(answers, ungraded = false) {
  if (ungraded) return { score: undefined, needsGrading: false };
  return {
    score: answers.reduce((sum, a) => sum + (a.points ?? 0), 0),
    needsGrading: answers.some(
      (a) => a.answer !== undefined && a.points === undefined,
    ),
  };
}

const MAX_FEEDBACK = 5000;

// A graded answer, as stored on an attempt.
type GradedAnswer = {
  question: string;
  answer?: unknown;
  correct?: boolean;
  autoPoints?: number;
  points?: number;
  feedback?: string;
  gradedBy?: string;
  gradedAt?: Date;
  aiAssisted?: boolean;
};

// Applies an instructor's grades to graded answers. Each grade is
// { question, points?, feedback?, aiAssisted? }:
// - points: between 0 and the question's points, or null to go back to the
//   automatic points. Ignored for ungraded surveys, which have no points.
// - feedback: plain text; blank removes it.
// Only answers that actually change get `grader` and `at` as gradedBy and
// gradedAt. Returns the new answers and totals, or { error } for the first bad
// grade.
export function applyGrades(
  questions,
  answers,
  grades,
  { grader, at, ungraded = false },
) {
  const next = new Map<string, GradedAnswer>(
    answers.map((a: GradedAnswer) => [a.question, { ...a }]),
  );
  for (const grade of grades ?? []) {
    const index = questions.findIndex((q) => q._id === grade?.question);
    if (index < 0) return { error: "That question isn't in this attempt." };
    const question = questions[index];
    const before: GradedAnswer = next.get(question._id) ?? {
      question: question._id,
    };
    const entry: GradedAnswer = { ...before };
    if (grade.points !== undefined && !ungraded) {
      const max = question.points ?? 0;
      if (grade.points === null) {
        entry.points = entry.autoPoints;
      } else if (
        typeof grade.points !== "number" ||
        !Number.isFinite(grade.points) ||
        grade.points < 0 ||
        grade.points > max
      ) {
        return {
          error: `Question ${index + 1}: points must be between 0 and ${max}.`,
        };
      } else {
        entry.points = grade.points;
      }
    }
    if (grade.feedback !== undefined) {
      const text =
        typeof grade.feedback === "string"
          ? grade.feedback.trim().slice(0, MAX_FEEDBACK)
          : "";
      entry.feedback = text || undefined;
    }
    if (grade.aiAssisted !== undefined) {
      entry.aiAssisted = grade.aiAssisted ? true : undefined;
    }
    if (
      entry.points !== before.points ||
      entry.feedback !== before.feedback ||
      entry.aiAssisted !== before.aiAssisted
    ) {
      entry.gradedBy = grader;
      entry.gradedAt = at;
    }
    next.set(question._id, entry);
  }
  const list = [...next.values()];
  return { answers: list, ...totals(list, ungraded) };
}
