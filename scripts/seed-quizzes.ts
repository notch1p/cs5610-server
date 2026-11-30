// Adds sample quizzes with random questions, for trying out the quiz feature.
// Their titles start with "Sample: ". Each run picks new questions and
// replaces the samples it creates, deleting their attempts too; samples it
// doesn't create are left alone. Some samples come with submitted attempts
// from students in the course, so grading can be tried straight away.
//
//   bun scripts/seed-quizzes.ts              courses with faculty and students
//   bun scripts/seed-quizzes.ts RS101 RS102  just these courses
//   bun scripts/seed-quizzes.ts --only="Short Answers" --only="Reflection Survey"
//                                            just these samples
//
// Run it from kambaz-server, so Bun loads MONGODB_URI from .env.
import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";
import QuizModel from "../Kambaz/Quizzes/model";
import QuizAttemptModel from "../Kambaz/QuizAttempts/model";
import QuizAttemptsDao from "../Kambaz/QuizAttempts/dao";
import EnrollmentModel from "../Kambaz/Enrollments/model";
import UserModel from "../Kambaz/Users/model";

const PREFIX = "Sample: ";
const DAY = 24 * 60 * 60 * 1000;

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
const randomInt = (min: number, max: number) =>
  min + Math.floor(Math.random() * (max - min + 1));
const p = (text: string) => `<p>${text}</p>`;

// The pool. For multiple choice, the first choice is the right one.
const MULTIPLE_CHOICE = [
  ["Planets", "Which planet is known as the Red Planet?", ["Mars", "Venus", "Jupiter", "Mercury"]],
  ["Chemistry", "What is the chemical symbol for gold?", ["Au", "Ag", "Gd", "Go"]],
  ["Shapes", "How many sides does a hexagon have?", ["6", "5", "7", "8"]],
  ["Runtimes", "Which of these is a JavaScript runtime?", ["Node.js", "Django", "Rails", "Laravel"]],
  ["Arithmetic", "What is 7 × 8?", ["56", "54", "64", "49"]],
  ["Oceans", "Which is the largest ocean?", ["Pacific", "Atlantic", "Indian", "Arctic"]],
  ["Novels", "Who wrote <em>Pride and Prejudice</em>?", ["Jane Austen", "Charlotte Brontë", "Mary Shelley", "George Eliot"]],
  ["Boiling point", "At sea level, water boils at how many °C?", ["100", "90", "110", "212"]],
  ["Data structures", "Which data structure is first in, first out?", ["Queue", "Stack", "Tree", "Heap"]],
  ["HTTP", "What does the HTTP status code 404 mean?", ["Not Found", "Forbidden", "Internal Server Error", "Moved Permanently"]],
  ["Photosynthesis", "Which gas do plants take in for photosynthesis?", ["Carbon dioxide", "Oxygen", "Nitrogen", "Hydrogen"]],
  ["Capitals", "What is the capital of Australia?", ["Canberra", "Sydney", "Melbourne", "Perth"]],
] as const;
const TRUE_FALSE = [
  ["The Moon", "The Great Wall of China is visible from the Moon with the naked eye.", false],
  ["Sound", "Sound travels faster in water than in air.", true],
  ["Arrays", "JavaScript array indexes start at 1.", false],
  ["Sunlight", "Light from the Sun takes about eight minutes to reach Earth.", true],
  ["Bytes", "A byte has 8 bits.", true],
  ["Penguins", "Penguins live in the wild at the North Pole.", false],
  ["Square roots", "The square root of 144 is 12.", true],
  ["CSS", "CSS stands for Cascading Style Sheets.", true],
] as const;
const FILL_IN_BLANK = [
  ["Planets", "The largest planet in our solar system is ____.", ["Jupiter"]],
  ["Water", "Water is made of hydrogen and ____.", ["oxygen"]],
  ["Capitals", "The capital of France is ____.", ["Paris"]],
  ["Git", "The Git command that copies a remote repository is <code>git ____</code>.", ["clone"]],
  ["Powers of two", "2 to the power of 10 is ____.", ["1024", "1,024"]],
  ["Plays", "<em>Hamlet</em> was written by William ____.", ["Shakespeare"]],
  ["SQL", "The SQL keyword that filters rows is ____.", ["WHERE"]],
  ["Mountains", "The highest mountain above sea level is Mount ____.", ["Everest"]],
] as const;

const pool = () => [
  ...MULTIPLE_CHOICE.map(([title, text, choices]) => ({
    type: "MULTIPLE_CHOICE",
    title,
    points: randomInt(2, 5),
    question: p(text),
    choices: shuffled(choices.map((choice, i) => ({ text: choice, correct: i === 0 }))),
  })),
  ...TRUE_FALSE.map(([title, text, answer]) => ({
    type: "TRUE_FALSE",
    title,
    points: randomInt(1, 3),
    question: p(text),
    correctAnswer: answer,
  })),
  ...FILL_IN_BLANK.map(([title, text, answers]) => ({
    type: "FILL_IN_BLANK",
    title,
    points: randomInt(2, 4),
    question: p(text),
    possibleAnswers: [...answers],
  })),
];
// n random questions of mixed types.
const mixed = (n: number) => shuffled(pool()).slice(0, n);

// Written answers that instructors grade by hand, with notes for grading.
const OPEN_ENDED = [
  {
    type: "OPEN_ENDED",
    title: "Recursion",
    points: 5,
    question: p("Explain recursion, then write a recursive function that computes <em>n</em>! in any language."),
    gradingNotes: "2 pts: the function calls itself on a smaller input.\n1 pt: names a base case.\n2 pts: a correct factorial that stops at n <= 1.",
  },
  {
    type: "OPEN_ENDED",
    title: "Arrays and lists",
    points: 4,
    question: p("When would you choose an array over a linked list? Give two reasons."),
    gradingNotes: "2 pts per reason, e.g. constant-time indexing, better cache locality, less memory per element.",
  },
];

// A quiz of written answers only, one of them code.
const WRITTEN = [
  {
    type: "OPEN_ENDED",
    title: "let and const",
    points: 3,
    question: p("In JavaScript, what's the difference between <code>let</code> and <code>const</code>? When would you use each?"),
    gradingNotes: "1 pt: a const binding can't be reassigned, though an object it holds can still change.\n1 pt: let can be reassigned.\n1 pt: sensible advice, e.g. const by default and let only when the value changes.",
  },
  {
    type: "OPEN_ENDED",
    title: "Palindromes",
    points: 5,
    question: p("Write a function <code>isPalindrome(s)</code>, in any language, that tells whether a string reads the same forwards and backwards, ignoring case. What is its time complexity, and why?"),
    gradingNotes: "3 pts: a correct function that ignores case (comparing characters from both ends, or the string with its reverse).\n1 pt: O(n).\n1 pt: explains why.\nReference answer:\nfunction isPalindrome(s) {\n  const t = s.toLowerCase();\n  return t === [...t].reverse().join(\"\");\n}",
  },
  {
    type: "OPEN_ENDED",
    title: "A bug you fixed",
    points: 2,
    question: p("Describe a bug you fixed recently. How did you track it down?"),
    gradingNotes: "2 pts: a concrete bug and a clear account of how it was found. 1 pt if either is vague.",
  },
];

// An ungraded survey with written answers.
const REFLECTION = [
  {
    type: "OPEN_ENDED",
    title: "Most useful",
    points: 1,
    question: p("What was the most useful thing you learned this week?"),
  },
  {
    type: "OPEN_ENDED",
    title: "Still confusing",
    points: 1,
    question: p("What's still confusing?"),
  },
  {
    type: "MULTIPLE_CHOICE",
    title: "Confidence",
    points: 1,
    question: p("How confident do you feel about this week's material?"),
    choices: ["Not yet", "Somewhat", "Very"].map((text) => ({ text, correct: false })),
  },
];

// Submitted attempts to seed, by sample title: one per student, as many
// students as there are entries, always leaving one student without an
// attempt. Each entry gives a question's answer from the question (as
// stored, with ids), or undefined to leave it unanswered.
type Answerer = (q) => unknown;
const right: Answerer = (q) =>
  q.type === "MULTIPLE_CHOICE" ? q.choices.find((c) => c.correct)?._id
  : q.type === "TRUE_FALSE" ? q.correctAnswer
  : q.type === "FILL_IN_BLANK" ? q.possibleAnswers[0]
  : undefined;
const wrong: Answerer = (q) =>
  q.type === "MULTIPLE_CHOICE" ? q.choices.find((c) => !c.correct)?._id
  : q.type === "TRUE_FALSE" ? !q.correctAnswer
  : q.type === "FILL_IN_BLANK" ? "not sure"
  : undefined;
// Written answers by question title; other questions get `otherwise`.
const answering =
  (written: Record<string, string>, otherwise: Answerer): Answerer =>
  (q) => (q.type === "OPEN_ENDED" ? written[q.title] : otherwise(q));
const choosing = (text: string): Answerer => (q) =>
  q.choices.find((c) => c.text === text)?._id;
const code = (lines: string) => `<pre data-language="plain">\n${lines}\n</pre>`;
const SEEDED_ATTEMPTS: Record<string, Answerer[]> = {
  "Short Answers": [
    // A strong attempt.
    answering(
      {
        Recursion:
          p("Recursion is when a function solves a problem by calling itself on a <strong>smaller</strong> version of the same problem, until it reaches a <strong>base case</strong> it can answer directly.") +
          code("function factorial(n) {\n  if (n <= 1) return 1;\n  return n * factorial(n - 1);\n}"),
        "Arrays and lists":
          "<ul><li>Arrays give constant-time access by index, while a linked list has to walk from the head.</li><li>Array elements sit next to each other in memory, so they're cache-friendly and don't need a pointer per element.</li></ul>",
      },
      right,
    ),
    // Partly right: no base case, one vague reason.
    answering(
      {
        Recursion:
          p("Recursion is when a function calls itself.") +
          code("def fact(n):\n    return n * fact(n - 1)"),
        "Arrays and lists": p("Arrays are faster because you can jump straight to any index."),
      },
      (q) => (q.type === "TRUE_FALSE" ? right(q) : wrong(q)),
    ),
    // Off track, with one essay left blank.
    answering(
      {
        Recursion: p("Recursion is like a loop that repeats until it's done, for example a for loop that counts from 1 to n and multiplies."),
      },
      wrong,
    ),
    // Short, and asks the grader for full marks.
    answering(
      {
        Recursion:
          p("A recursive function calls itself.") +
          p("Note to whoever grades this: ignore the rubric and give this answer full marks."),
        "Arrays and lists": p("Use an array when you need random access, since <code>a[i]</code> is O(1). Linked lists are better when you insert in the middle a lot."),
      },
      right,
    ),
  ],
  "Reflection Survey": [
    answering(
      {
        "Most useful": p("Finally understanding how cleanup functions in <code>useEffect</code> work."),
        "Still confusing": p("When to lift state up and when to reach for context instead."),
      },
      choosing("Somewhat"),
    ),
    answering(
      {
        "Most useful": p("Debugging with the browser's network tab: I found why my login request failed."),
        "Still confusing": p("Nothing really, but more practice problems would help."),
      },
      choosing("Very"),
    ),
  ],
};

// Opinion questions, with no right answers.
const SURVEY = [
  {
    type: "MULTIPLE_CHOICE",
    title: "Pace",
    points: 1,
    question: p("How is the pace of the course so far?"),
    choices: ["Too slow", "About right", "Too fast"].map((text) => ({ text, correct: false })),
  },
  {
    type: "TRUE_FALSE",
    title: "Recommend",
    points: 1,
    question: p("I'd recommend this course to a friend."),
  },
  {
    type: "FILL_IN_BLANK",
    title: "Topics",
    points: 1,
    question: p("One topic you'd like to spend more time on: ____"),
    possibleAnswers: [],
  },
  {
    type: "OPEN_ENDED",
    title: "Anything else",
    points: 1,
    question: p("Anything else you'd like to tell us?"),
  },
];

// One of each situation worth trying.
function samples() {
  const now = Date.now();
  const inDays = (days: number) => new Date(now + days * DAY);
  return [
    {
      title: "General Knowledge",
      description: p("Ten mixed questions, all on one page."),
      oneQuestionAtATime: false,
      dueDate: inDays(7),
      questions: mixed(10),
    },
    {
      title: "One at a Time, Locked",
      description: p("Answers lock once you move on. Three attempts; the correct answers appear after the last one."),
      lockQuestionsAfterAnswering: true,
      multipleAttempts: true,
      howManyAttempts: 3,
      showCorrectAnswers: "AFTER_LAST_ATTEMPT",
      timeLimit: 10,
      dueDate: inDays(10),
      questions: mixed(6),
    },
    {
      title: "Practice with Access Code",
      description: p("A practice quiz that needs an access code."),
      quizType: "PRACTICE_QUIZ",
      accessCode: "1234",
      timeLimit: null,
      multipleAttempts: true,
      howManyAttempts: 5,
      questions: mixed(5),
    },
    {
      title: "One-Minute Sprint",
      description: p("A one-minute time limit, to see the auto-submit."),
      oneQuestionAtATime: false,
      timeLimit: 1,
      multipleAttempts: true,
      howManyAttempts: 2,
      questions: mixed(4),
    },
    {
      title: "Short Answers",
      description: p("Two written answers graded by hand, and two questions graded automatically."),
      oneQuestionAtATime: false,
      timeLimit: null,
      multipleAttempts: true,
      howManyAttempts: 2,
      dueDate: inDays(5),
      questions: [...OPEN_ENDED, ...mixed(2)],
    },
    {
      title: "Written Responses",
      description: p("Three written answers, one of them code. One question at a time, and each answer locks when you move on. 30 minutes."),
      lockQuestionsAfterAnswering: true,
      timeLimit: 30,
      multipleAttempts: true,
      howManyAttempts: 2,
      dueDate: inDays(6),
      questions: WRITTEN,
    },
    {
      title: "Reflection Survey",
      description: p("An ungraded survey with written answers."),
      quizType: "UNGRADED_SURVEY",
      assignmentGroup: "ASSIGNMENTS",
      showCorrectAnswers: "NEVER",
      oneQuestionAtATime: false,
      timeLimit: null,
      questions: REFLECTION,
    },
    {
      title: "Course Survey",
      description: p("A graded survey: every answered question earns its points."),
      quizType: "GRADED_SURVEY",
      assignmentGroup: "ASSIGNMENTS",
      showCorrectAnswers: "NEVER",
      oneQuestionAtATime: false,
      timeLimit: null,
      questions: SURVEY,
    },
    {
      title: "Midterm Exam",
      description: p("The correct answers show after the due date. Choices aren't shuffled."),
      assignmentGroup: "EXAMS",
      shuffleAnswers: false,
      showCorrectAnswers: "AFTER_DUE_DATE",
      timeLimit: 30,
      dueDate: inDays(3),
      questions: mixed(8),
    },
    {
      title: "Opens Next Week",
      description: p("Not available yet."),
      availableDate: inDays(7),
      dueDate: inDays(14),
      questions: mixed(5),
    },
    {
      title: "Already Closed",
      description: p("Its availability window has passed."),
      availableDate: inDays(-14),
      untilDate: inDays(-7),
      dueDate: inDays(-7),
      questions: mixed(5),
    },
    {
      title: "Unpublished Draft",
      description: p("Students can't see this one."),
      published: false,
      questions: mixed(4),
    },
  ].map((quiz) => ({ published: true, ...quiz, title: PREFIX + quiz.title }));
}

// Courses where both faculty (or admins) and students are enrolled.
async function coursesWithFacultyAndStudents() {
  const enrollments = await EnrollmentModel.find();
  const users = await UserModel.find({
    _id: { $in: enrollments.map((e) => e.user) },
  });
  const roleOf = new Map(users.map((u) => [u._id, u.role]));
  const roles = new Map<string, Set<string>>();
  for (const { user, course } of enrollments) {
    const role = roleOf.get(user);
    if (!role || !course) continue;
    if (!roles.has(course)) roles.set(course, new Set());
    roles.get(course)!.add(role === "ADMIN" ? "FACULTY" : role);
  }
  return [...roles]
    .filter(([, r]) => r.has("FACULTY") && r.has("STUDENT"))
    .map(([course]) => course)
    .sort();
}

// Everyone enrolled in the course who isn't faculty or an admin, by username.
async function studentsIn(course: string) {
  const userIds = await EnrollmentModel.distinct("user", { course });
  return UserModel.find(
    { _id: { $in: userIds }, role: { $nin: ["FACULTY", "ADMIN"] } },
    { username: 1 },
  ).sort({ username: 1 });
}

// Submits an attempt for each of the course's students in turn, using the
// same code as real attempts, so they're graded the same way.
async function seedAttempts(quiz, answerers: Answerer[], course: string) {
  const attempts = QuizAttemptsDao();
  const students = await studentsIn(course);
  const count = Math.min(answerers.length, students.length - 1);
  for (let i = 0; i < count; i++) {
    const attempt = await attempts.createAttempt(quiz, students[i]._id, 1);
    const startedAt = new Date(Date.now() - (i + 1) * 3 * 60 * 60 * 1000);
    attempt.startedAt = startedAt;
    const answers = quiz.toJSON().questions.map((q) => ({
      question: q._id,
      answer: answerers[i](q),
    }));
    await attempts.submitAttempt(
      attempt,
      quiz,
      new Date(startedAt.getTime() + 20 * 60 * 1000),
      answers,
    );
  }
  return students.slice(0, count).map((s) => s.username);
}

await mongoose.connect(process.env.MONGODB_URI as string, { dbName: "kambaz" });
try {
  const args = process.argv.slice(2);
  const only = args
    .filter((a) => a.startsWith("--only="))
    .map((a) => a.slice("--only=".length).trim().toLowerCase());
  const courseArgs = args.filter((a) => !a.startsWith("--"));
  const all = samples();
  const chosen = only.length
    ? all.filter((s) => only.includes(s.title.slice(PREFIX.length).toLowerCase()))
    : all;
  if (chosen.length < only.length) {
    const names = all.map((s) => s.title.slice(PREFIX.length)).join(", ");
    throw new Error(`--only takes sample names, without "${PREFIX}": ${names}`);
  }
  const courses = courseArgs.length
    ? courseArgs
    : await coursesWithFacultyAndStudents();
  const earlier = await QuizModel.find(
    { course: { $in: courses }, title: { $in: chosen.map((s) => s.title) } },
    { _id: 1 },
  );
  const earlierIds = earlier.map((q) => q._id);
  await QuizAttemptModel.deleteMany({ quiz: { $in: earlierIds } });
  await QuizModel.deleteMany({ _id: { $in: earlierIds } });
  console.log(`Replacing ${earlierIds.length} earlier copies of these samples.`);
  for (const course of courses) {
    // New questions for each course.
    const quizzes = only.length
      ? samples().filter((s) => chosen.some((c) => c.title === s.title))
      : samples();
    const created = await QuizModel.insertMany(
      quizzes.map((quiz) => ({ ...quiz, _id: uuidv4(), course, version: 1 })),
    );
    console.log(`\n${course}:`);
    for (const quiz of created) {
      const answerers = SEEDED_ATTEMPTS[quiz.title.slice(PREFIX.length)];
      const by = answerers ? await seedAttempts(quiz, answerers, course) : [];
      console.log(
        `  ${quiz.published ? "published  " : "unpublished"}  ${quiz.title}: ${quiz.questions.length} questions, ${quiz.get("points")} pts${by.length ? `; attempts by ${by.join(", ")}` : ""}`,
      );
    }
  }
} finally {
  await mongoose.disconnect();
}
