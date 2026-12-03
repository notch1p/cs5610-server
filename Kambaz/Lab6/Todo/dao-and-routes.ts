import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";

const sample = {
  id: 1,
  title: "Task 1",
  completed: false,
  description: "desc1",
};

const schema = new mongoose.Schema(
  { _id: String, title: String, completed: Boolean, description: String },
  { collection: "todos" },
);
const model = mongoose.model("TodoModel", schema);
const getTodos = () => model.find({ completed: false });
const getTodo = (n) => model.findOne({ $or: [{ title: n }, { _id: n }] });
const updateTodo = (id, t) => model.updateOne({ _id: id }, { $set: t });
const deleteTodo = (n) => model.deleteOne({ $or: [{ title: n }, { _id: n }] });
const createTodo = (u) => model.create({ ...u, _id: uuidv4() });

export default function Todo(app) {
  app.get("/lab6/todos", async (req, res) => res.json(await getTodos()));
  app.post("/lab6/todos", async (req, res) => {
    const t = await createTodo(req.body);
    res.json(t);
  });
  app.get("/lab6/todos/:todoId", async (req, res) => {
    res.json(await getTodo(req.params.todoId));
  });
  app.put("/lab6/todos/:todoId", async (req, res) => {
    const { todoId } = req.params;
    const t = req.body;
    await updateTodo(todoId, t);
    res.json(t);
  });
  app.delete("/lab6/todos/:todoId", async (req, res) => {
    res.json(await deleteTodo(req.params.todoId));
  });
}
