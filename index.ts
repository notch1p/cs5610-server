import express from "express";
import Hello from "./Hello";
import Lab5 from "./Lab5/index";
import cors from "cors";
import UserRoutes from "./Kambaz/Users/routes";
import "dotenv/config";
import session from "express-session";
import CourseRoutes from "./Kambaz/Courses/routes";
import EnrollmentRoutes from "./Kambaz/Enrollments/routes";
import ModuleRoutes from "./Kambaz/Modules/routes";
import AssignmentRoutes from "./Kambaz/Assignments/routes";
import QuizRoutes from "./Kambaz/Quizzes/routes";
import QuizAttemptRoutes from "./Kambaz/QuizAttempts/routes";
import AiRoutes from "./Kambaz/AI/routes";
import mongoose from "mongoose";
import compression from "compression";
import Lab6 from "./Kambaz/Lab6";

const CLIENT_URL = process.env.CLIENT_URL?.split(/\s*,\s*/);
const MONGODB_URI = process.env.MONGODB_URI;
let MONGOOSE_STATUS = true,
  MONGOOSE_NOTE = "All good",
  MONGOOSE_DATABASE = "mongodb://[REDACTED]";
try {
  await mongoose.connect(MONGODB_URI, { dbName: "kambaz" });
} catch (e) {
  MONGOOSE_STATUS = false;
  MONGOOSE_NOTE = e.toString();
}
const app = express();
app.use(
  cors({
    credentials: true,
    origin: CLIENT_URL || "http://localhost:3000",
  }),
);
const sessionOptions: session.SessionOptions = {
  secret: process.env.SESSION_SECRET || "kambaz",
  resave: false,
  saveUninitialized: false,
};
if (process.env.SERVER_ENV !== "development") {
  sessionOptions.proxy = true;
  sessionOptions.cookie = {
    sameSite: "none",
    secure: true,
    domain: process.env.SERVER_URL,
  };
}
app.use(session(sessionOptions));
app.use(compression());
// Above the 100 kB default: quiz drafts carry the editor's HTML.
app.use(express.json({ limit: "2mb" }));
app.get("/lab6/status", (req, res) =>
  res.send({
    mongo: MONGOOSE_STATUS,
    database: MONGOOSE_DATABASE,
    note: MONGOOSE_NOTE,
  }),
);
Lab5(app);
Lab6(app);
Hello(app);
UserRoutes(app);
CourseRoutes(app);
EnrollmentRoutes(app);
ModuleRoutes(app);
AssignmentRoutes(app);
QuizRoutes(app);
QuizAttemptRoutes(app);
AiRoutes(app);
app.listen(process.env.PORT || 4000);
