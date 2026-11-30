import QuizAttemptsDao, { quizAsTaken } from "./dao";
import { loadQuiz } from "../Quizzes/access";
import {
  attemptsAllowed,
  availability,
  canSeeCorrectAnswers,
  deadline,
  isDropped,
  isExpired,
  questionForReview,
  questionForStudent,
} from "../Quizzes/rules";

const unavailable = {
  NOT_YET: "This quiz isn't available yet.",
  CLOSED: "This quiz is closed.",
};

export default function QuizAttemptRoutes(app) {
  const dao = QuizAttemptsDao();
  const userId = (req) => req.session["currentUser"]._id;

  // The quiz in :quizId, if the user is a student in its course. Faculty use
  // Preview rather than taking quizzes.
  const loadQuizForStudent = async (req, res) => {
    const found = await loadQuiz(req, res);
    if (!found) return null;
    if (found.role !== "STUDENT") {
      res.status(403).json({ message: "Faculty preview quizzes instead." });
      return null;
    }
    return found.quiz;
  };
  // The quiz in :quizId, if the user is faculty in its course.
  const loadQuizForFaculty = async (req, res) => {
    const found = await loadQuiz(req, res);
    if (!found) return null;
    if (found.role !== "FACULTY") {
      res.sendStatus(403);
      return null;
    }
    return found.quiz;
  };
  // The student's attempts at the quiz, oldest first, after submitting any
  // whose time ran out.
  const myAttempts = async (req, quiz, at) => {
    const attempts = await dao.findAttemptsForUser(quiz._id, userId(req));
    for (const attempt of attempts) await dao.finishIfExpired(attempt, quiz, at);
    return attempts;
  };
  const attemptsUsed = (attempts, quiz) =>
    attempts.filter((attempt) => !isDropped(attempt, quiz)).length;
  // :attemptId, if it's this student's in-progress attempt at this quiz.
  const loadOpenAttempt = async (req, res, quiz) => {
    const attempt = await dao.findAttemptById(req.params.attemptId);
    if (!attempt || attempt.quiz !== quiz._id || attempt.user !== userId(req)) {
      res.sendStatus(404);
      return null;
    }
    if (attempt.submittedAt) {
      res.status(409).json({ message: "This attempt was already submitted." });
      return null;
    }
    return attempt;
  };
  // :attemptId with its student's name, for faculty, if it's at this quiz.
  const loadAttemptForGrading = async (req, res, quiz) => {
    const attempt = await dao.findAttemptForGrading(req.params.attemptId);
    if (!attempt || attempt.quiz !== quiz._id) {
      res.sendStatus(404);
      return null;
    }
    return attempt;
  };

  // An attempt being taken, with its questions minus their answers. Choices
  // are shuffled when the quiz asks for it, freshly on each load.
  const takingView = (attempt, quiz) => ({
    _id: attempt._id,
    attemptNumber: attempt.attemptNumber,
    startedAt: attempt.startedAt,
    deadline: deadline(attempt, quiz),
    answers: attempt.answers.map(({ question, answer }) => ({ question, answer })),
    questions: quizAsTaken(attempt, quiz).questions.map((q) =>
      questionForStudent(q, quiz.shuffleAnswers),
    ),
  });
  const summary = (attempt, quiz) => {
    const dropped = isDropped(attempt, quiz);
    return {
      _id: attempt._id,
      attemptNumber: attempt.attemptNumber,
      score: attempt.score,
      maxScore: attempt.maxScore,
      submittedAt: attempt.submittedAt,
      needsGrading: !!attempt.needsGrading,
      dropped,
      // An attempt with its own copy of the questions can always be reviewed.
      reviewable: !!attempt.questions || !dropped,
    };
  };
  // A submitted attempt for the student to review. Grades and feedback are
  // always included; the right answers only when showCorrectAnswers allows.
  const reviewView = (attempt, quiz, used, at) => {
    const base = summary(attempt, quiz);
    if (!base.reviewable) return base;
    const showAnswers = canSeeCorrectAnswers(quiz, used, at);
    return {
      ...base,
      correctAnswersShown: showAnswers,
      answers: attempt.answers.map(
        ({ question, answer, correct, autoPoints, points, feedback, aiAssisted }) => ({
          question,
          answer,
          correct,
          autoPoints,
          points,
          feedback,
          aiAssisted,
        }),
      ),
      questions: quizAsTaken(attempt, quiz).questions.map((q) =>
        questionForReview(q, showAnswers),
      ),
    };
  };
  // A submitted attempt in full, for faculty: the questions with their
  // answers, who took it, and every grading field.
  const gradingView = (attempt, quiz) => {
    const { user } = attempt;
    return {
      ...summary(attempt, quiz),
      startedAt: attempt.startedAt,
      user: user && {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        username: user.username,
      },
      quizType: quiz.quizType,
      questions: quizAsTaken(attempt, quiz).questions,
      answers: attempt.toJSON().answers,
    };
  };

  // What the student's quiz details screen needs.
  const getStatus = async (req, res) => {
    const quiz = await loadQuizForStudent(req, res);
    if (!quiz) return;
    const at = new Date();
    const attempts = await myAttempts(req, quiz, at);
    const inProgress = attempts.find((attempt) => !attempt.submittedAt);
    const last = attempts.filter((attempt) => attempt.submittedAt).at(-1);
    const used = attemptsUsed(attempts, quiz);
    const allowed = attemptsAllowed(quiz);
    const open = availability(quiz, at);
    res.json({
      availability: open,
      attemptsAllowed: allowed,
      attemptsUsed: used,
      canStart: !inProgress && open === "AVAILABLE" && used < allowed,
      inProgress: inProgress
        ? { _id: inProgress._id, deadline: deadline(inProgress, quiz) }
        : null,
      lastAttempt: last ? summary(last, quiz) : null,
    });
  };
  // Starts an attempt, or resumes the one in progress.
  const startAttempt = async (req, res) => {
    const quiz = await loadQuizForStudent(req, res);
    if (!quiz) return;
    const at = new Date();
    const attempts = await myAttempts(req, quiz, at);
    const inProgress = attempts.find((attempt) => !attempt.submittedAt);
    if (inProgress) {
      res.json(takingView(inProgress, quiz));
      return;
    }
    const open = availability(quiz, at);
    if (open !== "AVAILABLE") {
      res.status(403).json({ message: unavailable[open] });
      return;
    }
    if (attemptsUsed(attempts, quiz) >= attemptsAllowed(quiz)) {
      res.status(403).json({ message: "No attempts left." });
      return;
    }
    if (quiz.accessCode && req.body?.accessCode !== quiz.accessCode) {
      res.status(403).json({ message: "Wrong access code." });
      return;
    }
    const attemptNumber = (attempts.at(-1)?.attemptNumber ?? 0) + 1;
    try {
      const attempt = await dao.createAttempt(quiz, userId(req), attemptNumber);
      res.json(takingView(attempt, quiz));
    } catch (e) {
      // Two starts at once: the unique index lets only one through.
      if (e.code !== 11000) throw e;
      res.status(409).json({ message: "An attempt was just started. Reload." });
    }
  };
  // The attempt in progress, e.g. after a reload. 404 when there's none.
  const getCurrentAttempt = async (req, res) => {
    const quiz = await loadQuizForStudent(req, res);
    if (!quiz) return;
    const attempts = await myAttempts(req, quiz, new Date());
    const inProgress = attempts.find((attempt) => !attempt.submittedAt);
    if (!inProgress) {
      res.sendStatus(404);
      return;
    }
    res.json(takingView(inProgress, quiz));
  };
  // Saves answers as the student goes. Body: { answers: [{ question, answer }] }.
  const saveAnswers = async (req, res) => {
    const quiz = await loadQuizForStudent(req, res);
    if (!quiz) return;
    const attempt = await loadOpenAttempt(req, res, quiz);
    if (!attempt) return;
    if (isExpired(attempt, quiz, new Date())) {
      await dao.submitAttempt(attempt, quiz, deadline(attempt, quiz));
      res.status(409).json({ message: "Time's up. The attempt was submitted." });
      return;
    }
    await dao.saveAnswers(attempt, quiz, req.body?.answers);
    res.json({
      answers: attempt.answers.map(({ question, answer }) => ({
        question,
        answer,
      })),
      deadline: deadline(attempt, quiz),
    });
  };
  // Submits and grades. Answers sent along still count within the grace
  // period after the deadline; after that only the saved ones do.
  const submitAttempt = async (req, res) => {
    const quiz = await loadQuizForStudent(req, res);
    if (!quiz) return;
    const attempt = await loadOpenAttempt(req, res, quiz);
    if (!attempt) return;
    const at = new Date();
    if (isExpired(attempt, quiz, at)) {
      await dao.submitAttempt(attempt, quiz, deadline(attempt, quiz));
    } else {
      await dao.submitAttempt(attempt, quiz, at, req.body?.answers);
    }
    const attempts = await dao.findAttemptsForUser(quiz._id, userId(req));
    res.json(reviewView(attempt, quiz, attemptsUsed(attempts, quiz), at));
  };
  // The student's last submitted attempt, for review; null when there's none.
  const getLastAttempt = async (req, res) => {
    const quiz = await loadQuizForStudent(req, res);
    if (!quiz) return;
    const at = new Date();
    const attempts = await myAttempts(req, quiz, at);
    const last = attempts.filter((attempt) => attempt.submittedAt).at(-1);
    res.json(
      last ? reviewView(last, quiz, attemptsUsed(attempts, quiz), at) : null,
    );
  };

  // Faculty: every student's attempts at the quiz.
  const findAttemptsForQuiz = async (req, res) => {
    const quiz = await loadQuizForFaculty(req, res);
    if (!quiz) return;
    const attempts = await dao.findAttemptsForQuiz(quiz._id);
    const at = new Date();
    for (const attempt of attempts) await dao.finishIfExpired(attempt, quiz, at);
    res.json(attempts);
  };
  // Faculty: one row per student in the course, with the attempt that counts,
  // their latest submitted one. Rows needing grading come first, then the
  // other students with an attempt, then those without; by name within each.
  const getGradingRows = async (req, res) => {
    const quiz = await loadQuizForFaculty(req, res);
    if (!quiz) return;
    const [students, attempts] = await Promise.all([
      dao.findStudentsInCourse(quiz.course),
      dao.findAttemptsForQuiz(quiz._id),
    ]);
    const at = new Date();
    for (const attempt of attempts) await dao.finishIfExpired(attempt, quiz, at);
    const rows = students.map((student) => {
      const theirs = attempts.filter((a) => a.user?._id === student._id);
      const latest = theirs.filter((a) => a.submittedAt).at(-1);
      return {
        user: {
          _id: student._id,
          firstName: student.firstName,
          lastName: student.lastName,
          username: student.username,
        },
        attempt: latest ? summary(latest, quiz) : null,
        inProgress: theirs.some((a) => !a.submittedAt),
      };
    });
    const rank = (row) => (row.attempt?.needsGrading ? 0 : row.attempt ? 1 : 2);
    res.json(rows.sort((a, b) => rank(a) - rank(b)));
  };
  // Faculty: one attempt in full, for grading.
  const getAttemptForGrading = async (req, res) => {
    const quiz = await loadQuizForFaculty(req, res);
    if (!quiz) return;
    const attempt = await loadAttemptForGrading(req, res, quiz);
    if (!attempt) return;
    await dao.finishIfExpired(attempt, quiz, new Date());
    res.json(gradingView(attempt, quiz));
  };
  // Faculty: saves grades. Body: { grades: [{ question, points, feedback }] }.
  // Only a student's latest submitted attempt can be graded.
  const saveGrades = async (req, res) => {
    const quiz = await loadQuizForFaculty(req, res);
    if (!quiz) return;
    const attempt = await loadAttemptForGrading(req, res, quiz);
    if (!attempt) return;
    if (!attempt.submittedAt) {
      res.status(409).json({ message: "This attempt is still in progress." });
      return;
    }
    const theirs = await dao.findAttemptsForUser(quiz._id, attempt.user._id);
    if (theirs.filter((a) => a.submittedAt).at(-1)?._id !== attempt._id) {
      res
        .status(409)
        .json({ message: "Only a student's latest attempt can be graded." });
      return;
    }
    const result = await dao.saveGrades(
      attempt,
      quiz,
      req.body?.grades,
      userId(req),
    );
    if (result.error) {
      res.status(400).json({ message: result.error });
      return;
    }
    res.json(gradingView(attempt, quiz));
  };

  app.get("/api/quizzes/:quizId/grading", getGradingRows);
  app.get("/api/quizzes/:quizId/attempts", findAttemptsForQuiz);
  app.post("/api/quizzes/:quizId/attempts", startAttempt);
  app.get("/api/quizzes/:quizId/attempts/status", getStatus);
  app.get("/api/quizzes/:quizId/attempts/current", getCurrentAttempt);
  app.get("/api/quizzes/:quizId/attempts/last", getLastAttempt);
  // After the fixed paths above, so they aren't read as attempt ids.
  app.get("/api/quizzes/:quizId/attempts/:attemptId", getAttemptForGrading);
  app.put("/api/quizzes/:quizId/attempts/:attemptId/answers", saveAnswers);
  app.put("/api/quizzes/:quizId/attempts/:attemptId/grades", saveGrades);
  app.post("/api/quizzes/:quizId/attempts/:attemptId/submit", submitAttempt);
}
