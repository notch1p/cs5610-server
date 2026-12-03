import EnrollmentsDao from "./dao";

export default function EnrollmentRoutes(app) {
  const dao = EnrollmentsDao();
  const enrollInCourse = async (req, res) => {
    const currentUser = req.session["currentUser"];
    if (!currentUser) {
      res.sendStatus(401);
      return;
    }
    await dao.enrollUserInCourse(currentUser._id, req.params.courseId);
    res.sendStatus(200);
  };
  const enrollInCourseAdmin = async (req, res) => {
    const { uid, cid } = req.params;
    await dao.enrollUserInCourse(uid, cid);
    res.sendStatus(200);
  };
  const unenrollFromCourse = async (req, res) => {
    const currentUser = req.session["currentUser"];
    if (!currentUser) {
      res.sendStatus(401);
      return;
    }
    await dao.unenrollUserFromCourse(currentUser._id, req.params.courseId);
    res.sendStatus(200);
  };
  const unenrollFromCourseAdmin = async (req, res) => {
    const { uid, cid } = req.params;
    await dao.unenrollUserFromCourse(uid, cid);
    res.sendStatus(200);
  };
  app.post("/api/users/current/courses/:courseId", enrollInCourse);
  app.delete("/api/users/current/courses/:courseId", unenrollFromCourse);
  app.post("/api/users/:uid/courses/:cid", enrollInCourseAdmin)
  app.delete("/api/users/:uid/courses/:cid", unenrollFromCourseAdmin)
}
