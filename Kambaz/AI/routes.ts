// AI help for faculty: improving one question in the editor, and suggesting a
// grade for one answer. Nothing here saves anything; faculty review every
// result and save it themselves. See docs/quiz-grading-ai.md, step 9.
import QuizAttemptsDao, { quizAsTaken } from "../QuizAttempts/dao";
import { loadQuiz } from "../Quizzes/access";
import {
  draftQuestion,
  gradePrompt,
  improvePrompt,
  MAX_INSTRUCTIONS,
  readGrade,
  readImprovedQuestion,
  type Problem,
  type Prompt,
} from "./prompts";
import { aiEnabled, askForJson, describeFailure, rateLimiter } from "./ai";

const REQUESTS_PER_HOUR = 30;

export default function AiRoutes(app) {
  const attemptsDao = QuizAttemptsDao();
  const takeTurn = rateLimiter(REQUESTS_PER_HOUR, 60 * 60_000);

  // The quiz in :quizId and the faculty's instructions, after the checks
  // both features share. Otherwise it answers the request and returns null.
  const prepare = async (req, res) => {
    const found = await loadQuiz(req, res);
    if (!found) return null;
    if (found.role !== "FACULTY") {
      res.sendStatus(403);
      return null;
    }
    if (!aiEnabled()) {
      res.status(503).json({ message: "AI isn't set up on this server." });
      return null;
    }
    const instructions = req.body?.instructions ?? "";
    if (typeof instructions !== "string" || instructions.length > MAX_INSTRUCTIONS) {
      res.status(400).json({
        message: `Instructions can be at most ${MAX_INSTRUCTIONS} characters.`,
      });
      return null;
    }
    return { quiz: found.quiz, instructions: instructions.trim() };
  };

  // Calls the model once the request has passed its checks, and answers with
  // the result or a readable error. Every call counts toward the
  // instructor's hourly limit, and is logged without its content.
  const run = async <T extends object>(
    req,
    res,
    prompt: Prompt,
    read: (json: Record<string, unknown>) => T | Problem,
  ) => {
    const userId = req.session["currentUser"]._id;
    const turn = takeTurn(userId);
    if (!turn.ok) {
      const minutes = Math.ceil(turn.retryInMs / 60_000);
      res.status(429).json({
        message: `That's ${REQUESTS_PER_HOUR} AI requests in the last hour. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
      });
      return;
    }
    const started = Date.now();
    const log = (outcome: string) =>
      console.log(
        `[ai] ${prompt.version} by ${userId} on quiz ${req.params.quizId}: ${outcome} in ${Date.now() - started} ms`,
      );
    try {
      const { value, tokens } = await askForJson(prompt, read);
      log(`ok, ${tokens} tokens`);
      res.json({ ...value, prompt: prompt.version });
    } catch (e) {
      const failure = describeFailure(e);
      log(`failed (${failure.status}): ${failure.detail ?? failure.message}`);
      res.status(failure.status).json({ message: failure.message });
    }
  };

  // Whether the AI features are available, so the client can hide them.
  const getStatus = (req, res) => {
    if (!req.session["currentUser"]) {
      res.sendStatus(401);
      return;
    }
    res.json({ enabled: aiEnabled() });
  };

  // Body: { question, instructions }, where `question` is the editor's
  // working copy, not necessarily saved. Answers { question }: the improved
  // question, with the same id, type and points.
  const improveQuestion = async (req, res) => {
    const ready = await prepare(req, res);
    if (!ready) return;
    const draft = draftQuestion(req.body?.question);
    if ("error" in draft) {
      res.status(400).json({ message: draft.error });
      return;
    }
    if (draft.blank && !ready.instructions) {
      res.status(400).json({ message: "Say what the new question should be about." });
      return;
    }
    const prompt = improvePrompt(
      draft.question,
      draft.blank,
      ready.instructions,
      ready.quiz.title,
    );
    await run(req, res, prompt, (json) => readImprovedQuestion(json, draft.question));
  };

  // Body: { question, instructions }, where `question` is a question's _id.
  // The question, its answer key or grading notes, and the answer all come
  // from the attempt, never from the request. Answers { points, feedback }
  // (no points for ungraded surveys).
  const suggestGrade = async (req, res) => {
    const ready = await prepare(req, res);
    if (!ready) return;
    const attempt = await attemptsDao.findAttemptById(req.params.attemptId);
    if (!attempt || attempt.quiz !== ready.quiz._id) {
      res.sendStatus(404);
      return;
    }
    if (!attempt.submittedAt) {
      res.status(409).json({ message: "This attempt is still in progress." });
      return;
    }
    const taken = quizAsTaken(attempt, ready.quiz);
    const question = taken.questions.find((q) => q._id === req.body?.question);
    if (!question) {
      res.status(400).json({ message: "That question isn't in this attempt." });
      return;
    }
    const answer = attempt
      .toJSON()
      .answers.find((a) => a.question === question._id);
    if (answer?.answer === undefined || answer.answer === null) {
      res.status(400).json({ message: "There's no answer to grade for this question." });
      return;
    }
    const ungraded = taken.quizType === "UNGRADED_SURVEY";
    const prompt = gradePrompt(question, answer, ready.instructions, ungraded);
    await run(req, res, prompt, (json) =>
      readGrade(json, { max: question.points ?? 0, ungraded }),
    );
  };

  app.get("/api/ai/status", getStatus);
  app.post("/api/quizzes/:quizId/ai/improve", improveQuestion);
  app.post("/api/quizzes/:quizId/attempts/:attemptId/ai/grade", suggestGrade);
}
