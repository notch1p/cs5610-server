import { v4 as uuidv4 } from "uuid";
import model from "./model";
import enrollmentModel from "../Enrollments/model";
import userModel from "../Users/model";
import { deadline, isExpired } from "../Quizzes/rules";
import { applyGrades, grade, mergeAnswers } from "../Quizzes/grading";

// The answers saved on an attempt document, as plain objects.
const savedAnswers = (attempt) =>
  attempt.answers
    .map(({ question, answer }) => ({ question, answer }))
    .filter((a) => a.answer !== undefined);

// The quiz as an attempt saw it, as a plain object: the quiz's settings with
// the attempt's copy of the questions. Attempts from before copies were kept
// use the quiz's current questions.
// Grading notes are the exception: they come from the quiz as it is now, so
// rubrics refined after submissions arrive apply to them. Students never see
// the notes, so this doesn't change what an attempt showed.
export function quizAsTaken(attempt, quiz) {
  const plain = quiz.toJSON();
  if (!attempt.questions) return plain;
  const current = new Map<string, { type: string; gradingNotes?: string }>(
    plain.questions.map((q) => [q._id, q]),
  );
  const questions = attempt.toJSON().questions.map((q) => {
    const now = current.get(q._id);
    return now?.type === q.type ? { ...q, gradingNotes: now.gradingNotes } : q;
  });
  return { ...plain, questions };
}

// The student fields loaded with an attempt for faculty.
type Student = {
  _id: string;
  firstName?: string;
  lastName?: string;
  username?: string;
};
const STUDENT_FIELDS = "firstName lastName username";

export default function QuizAttemptsDao() {
  const findAttemptById = (attemptId) => model.findById(attemptId);
  const findAttemptForGrading = (attemptId) =>
    model.findById(attemptId).populate<{ user: Student }>("user", STUDENT_FIELDS);
  // Oldest first, so the last one is the latest attempt.
  const findAttemptsForUser = (quizId, userId) =>
    model.find({ quiz: quizId, user: userId }).sort({ attemptNumber: 1 });
  const findAttemptsForQuiz = (quizId) =>
    model
      .find({ quiz: quizId })
      .sort({ user: 1, attemptNumber: 1 })
      .populate<{ user: Student }>("user", STUDENT_FIELDS);
  // Everyone enrolled in the course who isn't faculty or an admin.
  const findStudentsInCourse = async (courseId) => {
    const userIds = await enrollmentModel.distinct("user", { course: courseId });
    return userModel
      .find(
        { _id: { $in: userIds }, role: { $nin: ["FACULTY", "ADMIN"] } },
        STUDENT_FIELDS,
      )
      .sort({ lastName: 1, firstName: 1 });
  };
  // Starts an attempt with its own copy of the quiz's questions.
  const createAttempt = (quiz, userId, attemptNumber) =>
    model.create({
      _id: uuidv4(),
      quiz: quiz._id,
      user: userId,
      attemptNumber,
      quizVersion: quiz.version,
      questions: quiz.toJSON().questions,
    });
  // Saves answers while the attempt is in progress (see mergeAnswers).
  const saveAnswers = (attempt, quiz, answers) => {
    attempt.set(
      "answers",
      mergeAnswers(quizAsTaken(attempt, quiz), savedAnswers(attempt), answers),
    );
    return attempt.save();
  };
  // Grades the attempt against its questions and marks it submitted.
  // `answers`, when given, are applied first.
  const submitAttempt = (attempt, quiz, submittedAt, answers?) => {
    const taken = quizAsTaken(attempt, quiz);
    const saved = savedAnswers(attempt);
    const final = answers ? mergeAnswers(taken, saved, answers) : saved;
    attempt.set({ ...grade(taken, final), submittedAt });
    return attempt.save();
  };
  // Submits an in-progress attempt whose time ran out, as of its deadline and
  // with the answers saved by then.
  const finishIfExpired = async (attempt, quiz, at) => {
    if (!attempt.submittedAt && isExpired(attempt, quiz, at)) {
      await submitAttempt(attempt, quiz, deadline(attempt, quiz));
    }
    return attempt;
  };
  // Applies an instructor's grades (see applyGrades). Resolves to { error }
  // when a grade is invalid, and saves nothing then.
  const saveGrades = async (
    attempt,
    quiz,
    grades,
    grader,
  ): Promise<{ error?: string }> => {
    const taken = quizAsTaken(attempt, quiz);
    const result = applyGrades(taken.questions, attempt.toJSON().answers, grades, {
      grader,
      at: new Date(),
      ungraded: taken.quizType === "UNGRADED_SURVEY",
    });
    if ("error" in result) return result;
    attempt.set({
      answers: result.answers,
      score: result.score,
      needsGrading: result.needsGrading,
    });
    await attempt.save();
    return {};
  };
  return {
    findAttemptById,
    findAttemptForGrading,
    findAttemptsForUser,
    findAttemptsForQuiz,
    findStudentsInCourse,
    createAttempt,
    saveAnswers,
    submitAttempt,
    finishIfExpired,
    saveGrades,
  };
}
