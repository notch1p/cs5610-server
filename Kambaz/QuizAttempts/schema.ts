import mongoose from "mongoose";
import questionSchema from "../Quizzes/questionSchema";

// One entry per answered question while the attempt is in progress, then one
// per question once it's graded. `answer` keeps the raw response, so a regrade
// is always possible.
const answerSchema = new mongoose.Schema(
  {
    question: String, // the question's _id
    // MULTIPLE_CHOICE: the chosen choice's _id. TRUE_FALSE: true or false.
    // FILL_IN_BLANK: the text typed into the blank.
    answer: mongoose.Schema.Types.Mixed,
    correct: Boolean, // the automatic verdict
    autoPoints: Number, // what automatic grading gave
    // The points that count: autoPoints, unless an instructor changed them.
    // Unset while the answer awaits grading.
    points: Number,
    feedback: String, // plain text from the instructor, shown to the student
    gradedBy: String, // user _id of whoever last changed points or feedback
    gradedAt: Date,
    aiAssisted: Boolean, // the instructor accepted an AI suggestion
  },
  { _id: false },
);

const attemptSchema = new mongoose.Schema(
  {
    _id: String,
    quiz: { type: String, ref: "QuizModel", required: true },
    user: { type: String, ref: "UserModel", required: true },
    attemptNumber: { type: Number, required: true }, // 1, 2, ...
    // The quiz's `version` when the attempt started. Once the questions
    // change, the attempt is "dropped": it no longer counts toward the
    // attempt limit.
    quizVersion: { type: Number, required: true },
    startedAt: { type: Date, default: Date.now },
    submittedAt: Date, // unset while the attempt is in progress
    // A copy of the quiz's questions, answers included, taken when the
    // attempt started. Taking, review and grading all use it, so the attempt
    // always matches what the student saw. Attempts from before copies were
    // kept have none, and use the quiz's current questions.
    questions: { type: [questionSchema], default: undefined },
    answers: [answerSchema],
    score: Number, // the sum of the points set so far
    maxScore: Number, // the questions' total when the attempt was submitted
    // True while an answered question still awaits grading.
    needsGrading: { type: Boolean, default: false },
  },
  { collection: "quiz-attempts" },
);
// Also stops a double "start" from creating two attempts with the same number.
attemptSchema.index({ quiz: 1, user: 1, attemptNumber: 1 }, { unique: true });
export default attemptSchema;
