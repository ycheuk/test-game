import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, doc, setDoc, getDoc, updateDoc, onSnapshot, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* ============ 1. FIREBASE CONFIG ============ */
const firebaseConfig = {
  apiKey: "AIzaSyD5AAo3-_mEL5ydqYoHUfqano8DSj771mU",
  authDomain: "who-knows-who-better-5d3a6.firebaseapp.com",
  projectId: "who-knows-who-better-5d3a6",
  storageBucket: "who-knows-who-better-5d3a6.firebasestorage.app",
  messagingSenderId: "948094366820",
  appId: "1:948094366820:web:aae16a98a85db838db5b71"
};
/* ============================================ */

const db = getFirestore(initializeApp(firebaseConfig));

/* ============ 2. QUESTIONS ============
   Write each one as a question about the OTHER person using {n}'s.
   The person being asked sees it as "your". Add as many as you like. */
const QUESTIONS = [
  "What is {n}'s favorite fast food?",
  "What is {n}'s favorite fictional character?",
  "What is {n}'s least favorite character?",
  "What is {n}'s favorite movie/series genre?"
];
const QUESTIONS_PER_GAME = 8; // each question is played twice (once per player)
/* ====================================== */

/* ============ 3. AVATAR + ANIMATION SETTINGS ============ */
const IMAGE_FOLDER = "images/";   // folder holding image1.png ... image5.png
const PRESET_COUNT = 5;           // how many provided images to look for
const FLY_SIZE = 80;              // size of flying avatars (px)
const BASE_SPEED = 70;            // drift speed (px per second). Lower = slower
const TRICK_MIN_MS = 2500;        // a random trick happens every X to Y ms
const TRICK_MAX_MS = 7000;
/* ========================================================= */

const $ = (id) => document.getElementById(id);
const roomRef = (code) => doc(db, "rooms", code);
const rand = (min, max) => min + Math.random() * (max - min);

let roomCode = null;
let role = null;        // "p1" or "p2"
let unsubscribe = null;
let lastRoom = null;
let lastRound = -1;
let busy = false;
let myAvatar = null;    // chosen picture (a small data URL or an image path)

/* ---------- small helpers ---------- */
const SCREENS = ["home", "lobby", "game", "results"];
function showScreen(name) {
  SCREENS.forEach((s) => $(s).classList.toggle("hidden", s !== name));
  if (name !== "game") clearFlyers(); // avatars only fly during the game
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

/* ---------- profile picture ---------- */
function setAvatar(src) {
  myAvatar = src;
  $("avatarPreview").src = src;
  toggle("avatarPreview", true);
  toggle("avatarPlaceholder", false);
}

// Crops the photo to a square and shrinks it to a tiny thumbnail, so only
// a few KB get stored. The original file never leaves the device.
function fileToThumbnail(file, size = 96) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const side = Math.min(img.width, img.height);
      canvas.getContext("2d").drawImage(
        img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size
      );
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Unreadable image")); };
    img.src = url;
  });
}

// Fallback if nobody picks a picture: a colored circle with their initial
function initialAvatar(name) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d");
  const colors = ["#4a6b4f", "#c0675a", "#d9a441", "#5a7fc0", "#8a5ac0"];
  ctx.fillStyle = colors[name.length % colors.length];
  ctx.fillRect(0, 0, 96, 96);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 52px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText([...name][0].toUpperCase(), 48, 52);
  return canvas.toDataURL("image/png");
}

function buildPresetGrid() {
  for (let i = 1; i <= PRESET_COUNT; i++) {
    const src = `${IMAGE_FOLDER}image${i}.png`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset";
    const img = document.createElement("img");
    img.src = src;
    img.alt = `Profile picture option ${i}`;
    img.onerror = () => btn.remove(); // skip images you haven't added yet
    btn.appendChild(img);
    btn.addEventListener("click", () => { setAvatar(src); toggle("presetGrid", false); });
    $("presetGrid").appendChild(btn);
  }
}

/* ---------- create / join / leave ---------- */
async function createRoom() {
  const name = $("name").value.trim();
  if (!name) return setError("Enter your name first.");
  const code = makeCode();
  await setDoc(roomRef(code), {
    names: { p1: name, p2: null },
    avatars: { p1: myAvatar || initialAvatar(name), p2: null },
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
  await updateDoc(roomRef(code), {
    "names.p2": name,
    "avatars.p2": myAvatar || initialAvatar(name),
    status: "playing"
  });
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

/* ---------- flying avatars ---------- */
const arena = $("arena");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const flyers = {};        // "p1" / "p2" -> flyer object
let rafId = null;
let lastTime = 0;

// Funny movements. Each one gets a flyer and does something silly.
const TRICKS = [
  // suddenly huge
  (f) => f.img.animate(
    [{ transform: "scale(1)" }, { transform: "scale(2.8)" }, { transform: "scale(2.8)" }, { transform: "scale(1)" }],
    { duration: 1800, easing: "ease-in-out" }),
  // shake
  (f) => f.img.animate(
    [{ transform: "translate(0,0) rotate(0deg)" },
     { transform: "translate(-8px,3px) rotate(-14deg)" },
     { transform: "translate(8px,-3px) rotate(14deg)" },
     { transform: "translate(0,0) rotate(0deg)" }],
    { duration: 160, iterations: 8 }),
  // spin
  (f) => f.img.animate(
    [{ transform: "rotate(0deg)" }, { transform: "rotate(720deg)" }],
    { duration: 1300, easing: "ease-in-out" }),
  // jelly squish
  (f) => f.img.animate(
    [{ transform: "scale(1,1)" }, { transform: "scale(1.5,0.55)" }, { transform: "scale(0.7,1.4)" },
     { transform: "scale(1.2,0.85)" }, { transform: "scale(1,1)" }],
    { duration: 900 }),
  // 3D flip
  (f) => f.img.animate(
    [{ transform: "perspective(300px) rotateY(0deg)" }, { transform: "perspective(300px) rotateY(360deg)" }],
    { duration: 900, easing: "ease-in-out" }),
  // suddenly tiny
  (f) => f.img.animate(
    [{ transform: "scale(1)" }, { transform: "scale(0.35)" }, { transform: "scale(0.35)" }, { transform: "scale(1)" }],
    { duration: 1400, easing: "ease-in-out" }),
  // speed burst
  (f) => { f.mul = 5; },
  // sudden U-turn
  (f) => { f.vx = -f.vx; f.vy = -f.vy; }
];

function placeFlyer(f) {
  f.el.style.transform = `translate(${f.x}px, ${f.y}px)`;
}

function addFlyer(key, src) {
  const el = document.createElement("div");
  el.className = "flyer";
  el.style.width = el.style.height = `${FLY_SIZE}px`;
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  el.appendChild(img);
  arena.appendChild(el);

  const f = {
    el, img,
    x: rand(0, Math.max(1, window.innerWidth - FLY_SIZE)),
    y: rand(0, Math.max(1, window.innerHeight - FLY_SIZE)),
    vx: (Math.random() < 0.5 ? -1 : 1) * BASE_SPEED * rand(0.6, 1),
    vy: (Math.random() < 0.5 ? -1 : 1) * BASE_SPEED * rand(0.6, 1),
    mul: 1,   // speed multiplier (used by the speed burst, eases back to 1)
    nextTrick: performance.now() + rand(TRICK_MIN_MS, TRICK_MAX_MS)
  };
  flyers[key] = f;
  placeFlyer(f);
  startLoop();
}

function removeFlyer(key) {
  const f = flyers[key];
  if (!f) return;
  delete flyers[key];
  if (reduceMotion) return f.el.remove();
  // little "pop" when they submit their answer
  f.img.animate(
    [{ transform: "scale(1)", opacity: 1 }, { transform: "scale(1.4)", opacity: 1, offset: 0.3 },
     { transform: "scale(0)", opacity: 0 }],
    { duration: 350, fill: "forwards" }
  ).onfinish = () => f.el.remove();
}

function clearFlyers() {
  Object.keys(flyers).forEach(removeFlyer);
}

// Show a flying avatar for each player who hasn't answered yet.
function syncFlyers(room) {
  ["p1", "p2"].forEach((key) => {
    const src = room.avatars && room.avatars[key];
    const wantFlyer = src && room.answers[key] === null;
    if (wantFlyer && !flyers[key]) addFlyer(key, src);
    else if (!wantFlyer && flyers[key]) removeFlyer(key);
  });
}

function startLoop() {
  if (rafId !== null || reduceMotion) return; // reduced motion: avatars stay still
  lastTime = performance.now();
  rafId = requestAnimationFrame(tick);
}

function tick(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  const maxX = Math.max(0, window.innerWidth - FLY_SIZE);
  const maxY = Math.max(0, window.innerHeight - FLY_SIZE);

  for (const f of Object.values(flyers)) {
    f.mul += (1 - f.mul) * Math.min(1, dt * 1.5); // ease back to normal speed
    f.x += f.vx * f.mul * dt;
    f.y += f.vy * f.mul * dt;

    // bounce off the screen edges, like the DVD logo
    if (f.x < 0) { f.x = 0; f.vx = Math.abs(f.vx); }
    else if (f.x > maxX) { f.x = maxX; f.vx = -Math.abs(f.vx); }
    if (f.y < 0) { f.y = 0; f.vy = Math.abs(f.vy); }
    else if (f.y > maxY) { f.y = maxY; f.vy = -Math.abs(f.vy); }
    placeFlyer(f);

    if (now >= f.nextTrick) {
      TRICKS[Math.floor(Math.random() * TRICKS.length)](f);
      f.nextTrick = now + rand(TRICK_MIN_MS, TRICK_MAX_MS);
    }
  }
  rafId = Object.keys(flyers).length ? requestAnimationFrame(tick) : null;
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
  syncFlyers(room);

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

// profile picture buttons
$("uploadBtn").addEventListener("click", () => $("fileInput").click());
$("presetBtn").addEventListener("click", () => $("presetGrid").classList.toggle("hidden"));
$("fileInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  setError();
  if (!file) return;
  if (!file.type.startsWith("image/")) return setError("Please choose an image file.");
  try { setAvatar(await fileToThumbnail(file)); }
  catch { setError("Couldn't read that image. Try a JPG or PNG."); }
});

buildPresetGrid();

/* ---------- restore session after a refresh ---------- */
const saved = JSON.parse(sessionStorage.getItem("kmg-session") || "null");
if (saved) enterRoom(saved.code, saved.role);
else showScreen("home");
