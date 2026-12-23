import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, doc, setDoc, getDoc, updateDoc, onSnapshot, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* ============ 1. PASTE YOUR FIREBASE CONFIG HERE ============ */
const firebaseConfig = {
  apiKey: "AIzaSyD5AAo3-_mEL5ydqYoHUfqano8DSj771mU",
  authDomain: "who-knows-who-better-5d3a6.firebaseapp.com",
  projectId: "who-knows-who-better-5d3a6",
  storageBucket: "who-knows-who-better-5d3a6.firebasestorage.app",
  messagingSenderId: "948094366820",
  appId: "1:948094366820:web:aae16a98a85db838db5b71"
};
/* ============================================================ */

const db = getFirestore(initializeApp(firebaseConfig));

/* ============ 2. QUESTIONS ============
   Write each one as a question about the OTHER person using {n}'s.
   The person being asked sees it as "your". Add as many as you like. */
const QUESTIONS = [
  "What is {n}'s favorite color?",
  "What is {n}'s go-to comfort food?",
  "What is {n}'s dream vacation destination?",
  "What is {n}'s favorite movie?",
  "What is {n}'s dream job?",
  "What is {n}'s favorite season?",
  "What superpower would {n} pick?",
  "What is {n}'s most-played song lately?",
  "Is {n} a morning person or a night owl?",
  "What is {n}'s biggest pet peeve?"
];
const QUESTIONS_PER_GAME = 8; // each question is played twice (once per player)
/* ====================================== */

const $ = (id) => document.getElementById(id);
const roomRef = (code) => doc(db, "rooms", code);

let roomCode = null;
let role = null;        // "p1" or "p2"
let unsubscribe = null;
let lastRoom = null;
let lastRound = -1;
let busy = false;

/* ---------- small helpers ---------- */
const SCREENS = ["home", "lobby", "game", "results"];
function showScreen(name) {
  SCREENS.forEach((s) => $(s).classList.toggle("hidden", s !== name));
}
function setError(msg = "") { $("error").textContent = msg; }
function toggle(id, visible) { $(id).classList.toggle("hidden", !visible); }

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alike characters
  return Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

function pickQuestions() {
  const idx = QUESTIONS.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, Math.min(QUESTIONS_PER_GAME, QUESTIONS.length));
}

async function run(action) {
  setError();
  try { await action(); }
  catch (err) { console.error(err); setError("Something went wrong. Check your connection and try again."); }
}

/* ---------- create / join / leave ---------- */
async function createRoom() {
  const name = $("name").value.trim();
  if (!name) return setError("Enter your name first.");
  const code = makeCode();
  await setDoc(roomRef(code), {
    names: { p1: name, p2: null },
    status: "waiting",          // "waiting" -> "playing"
    order: pickQuestions(),     // question indexes for this game
    round: 0,                   // 0..(questions * 2 - 1)
    answers: { p1: null, p2: null },
    scores: { p1: 0, p2: 0 },   // a point goes to whoever guessed correctly
    createdAt: serverTimestamp()
  });
  enterRoom(code, "p1");
}

async function joinRoom() {
  const name = $("name").value.trim();
  const code = $("code").value.trim().toUpperCase();
  if (!name) return setError("Enter your name first.");
  if (code.length !== 5) return setError("Room codes are 5 characters.");
  const snap = await getDoc(roomRef(code));
  if (!snap.exists()) return setError("Room not found. Check the code.");
  if (snap.data().names.p2) return setError("That room is already full.");
  await updateDoc(roomRef(code), { "names.p2": name, status: "playing" });
  enterRoom(code, "p2");
}

function enterRoom(code, myRole) {
  roomCode = code;
  role = myRole;
  // sessionStorage is per-tab, so a refresh keeps you in the game
  // and you can still test with two tabs on one computer.
  sessionStorage.setItem("kmg-session", JSON.stringify({ code, role }));
  if (unsubscribe) unsubscribe();
  unsubscribe = onSnapshot(roomRef(code), (snap) => {
    if (!snap.exists()) return leave();
    lastRoom = snap.data();
    render(lastRoom);
  });
}

function leave() {
  if (unsubscribe) unsubscribe();
  sessionStorage.removeItem("kmg-session");
  roomCode = role = lastRoom = null;
  lastRound = -1;
  setError();
  showScreen("home");
}

/* ---------- gameplay actions ---------- */
async function submitAnswer() {
  const text = $("answerInput").value.trim();
  if (!text) return setError("Type an answer first.");
  $("submitBtn").disabled = true;
  await updateDoc(roomRef(roomCode), { [`answers.${role}`]: text });
}

// Only the person whose answer is being guessed (the "subject") can judge.
async function judge(correct) {
  if (busy) return;
  busy = true;
  const guesser = role === "p1" ? "p2" : "p1";
  try {
    await updateDoc(roomRef(roomCode), {
      [`scores.${guesser}`]: increment(correct ? 1 : 0),
      round: increment(1),
      "answers.p1": null,
      "answers.p2": null
    });
  } finally { busy = false; }
}

async function endGame() {
  if (!confirm("End the game for both players?")) return;
  await updateDoc(roomRef(roomCode), { status: "ended" });
}

/* ---------- rendering (runs on every database change) ---------- */
function render(room) {
  if (room.status === "waiting") {
    $("lobbyCode").textContent = roomCode;
    return showScreen("lobby");
  }

  if (room.status === "ended") return renderResults(room, true);

  const totalRounds = room.order.length * 2;
  if (room.round >= totalRounds) return renderResults(room);

  showScreen("game");

  // Even rounds: player 1 is the subject. Odd rounds: player 2.
  const subject = room.round % 2 === 0 ? "p1" : "p2";
  const guesser = subject === "p1" ? "p2" : "p1";
  const iAmSubject = role === subject;
  const subjectName = room.names[subject];
  const guesserName = room.names[guesser];
  const template = QUESTIONS[room.order[Math.floor(room.round / 2)]];

  $("progress").textContent = `Round ${room.round + 1} of ${totalRounds}`;
  $("scoreboard").textContent = `${room.names.p1} ${room.scores.p1} | ${room.names.p2} ${room.scores.p2}`;

  const bothAnswered = room.answers.p1 !== null && room.answers.p2 !== null;

  $("question").textContent = iAmSubject
    ? template.replace("{n}'s", "your").replace("{n}", "you")
    : template.replaceAll("{n}", subjectName);

  // Reset the input only when a new round starts, so typing isn't wiped mid-answer
  if (room.round !== lastRound) {
    $("answerInput").value = "";
    $("submitBtn").disabled = false;
    lastRound = room.round;
  }

  toggle("answerBox", false);
  toggle("revealBox", false);
  toggle("judgeBox", false);
  toggle("waitingMsg", false);

  if (!bothAnswered) {
    $("prompt").textContent = iAmSubject
      ? "Write your real answer."
      : `Guess what ${subjectName} will say.`;
    if (room.answers[role] === null) {
      toggle("answerBox", true);
    } else {
      const other = role === "p1" ? room.names.p2 : room.names.p1;
      $("waitingMsg").textContent = `Waiting for ${other}...`;
      toggle("waitingMsg", true);
    }
  } else {
    $("prompt").textContent = "";
    $("subjectLabel").textContent = `${subjectName}'s answer:`;
    $("realAnswer").textContent = room.answers[subject];
    $("guesserLabel").textContent = `${guesserName}'s guess:`;
    $("guessAnswer").textContent = room.answers[guesser];
    toggle("revealBox", true);
    if (iAmSubject) {
      toggle("judgeBox", true);
    } else {
      $("waitingMsg").textContent = `Waiting for ${subjectName} to judge your guess...`;
      toggle("waitingMsg", true);
    }
  }
}

function renderResults(room, endedEarly = false) {
  const { p1, p2 } = room.scores;
  $("winner").textContent = endedEarly
    ? "Game ended"
    : p1 === p2
      ? "It's a tie!"
      : `${p1 > p2 ? room.names.p1 : room.names.p2} knows their partner better!`;
  $("finalScores").textContent = `${room.names.p1}: ${p1} | ${room.names.p2}: ${p2}`;
  showScreen("results");
}

/* ---------- wire up buttons ---------- */
$("createBtn").addEventListener("click", () => run(createRoom));
$("joinBtn").addEventListener("click", () => run(joinRoom));
$("cancelBtn").addEventListener("click", leave);
$("againBtn").addEventListener("click", leave);
$("submitBtn").addEventListener("click", () => run(submitAnswer));
$("yesBtn").addEventListener("click", () => run(() => judge(true)));
$("noBtn").addEventListener("click", () => run(() => judge(false)));
$("answerInput").addEventListener("keydown", (e) => { if (e.key === "Enter") run(submitAnswer); });
$("endBtn").addEventListener("click", () => run(endGame));

/* ---------- restore session after a refresh ---------- */
const saved = JSON.parse(sessionStorage.getItem("kmg-session") || "null");
if (saved) enterRoom(saved.code, saved.role);
else showScreen("home");
