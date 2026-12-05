import express from "express";
import Hello from "./Hello";
import Lab5 from "./Lab5/index";
import cors from "cors";
import UserRoutes from "./Kambaz/Users/routes";
import "dotenv/config";
import session from "express-session";
import MongoStore from "connect-mongo";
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
const development = process.env.SERVER_ENV === "development";
// Each browser gets its own session, kept in MongoDB so that restarts and
// deploys don't sign everyone out. If MongoDB couldn't be reached, sessions
// stay in memory and /lab6/status reports the problem.
const sessionOptions: session.SessionOptions = {
  // Not the default "connect.sid": browsers may still hold old cookies of
  // that name, set with a Domain attribute, which would be sent first and
  // shadow the new host-only cookie.
  name: "kambaz.sid",
  secret: process.env.SESSION_SECRET || "kambaz",
  resave: false,
  saveUninitialized: false,
  store: MONGOOSE_STATUS
    ? MongoStore.create({
        client: mongoose.connection.getClient(),
        dbName: "kambaz",
        // Local servers share the database, but not the deployed sessions.
        collectionName: development ? "sessions-dev" : "sessions",
        ttl: 14 * 24 * 60 * 60, // seconds; MongoDB deletes expired sessions
        // Rewrite an unchanged session's expiry at most once a day.
        touchAfter: 24 * 60 * 60,
      })
    : undefined,
};
if (!development) {
  // Render's proxy terminates HTTPS; trust it so the cookie can be Secure.
  sessionOptions.proxy = true;
  // Host-only (no Domain attribute), so it belongs to whichever host serves
  // the API. With the API on a subdomain of the client's site (see
  // docs/deployment.md) it's a first-party cookie, which browsers don't block.
  // SameSite=None still lets it work from another site, where the browser
  // allows third-party cookies.
  sessionOptions.cookie = { sameSite: "none", secure: true };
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
