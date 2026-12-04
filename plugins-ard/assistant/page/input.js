const box = document.getElementById("box");
const shots = document.getElementById("shots");
const send = (value) => window.ardia && window.ardia.send(value);
const MAX_IMAGES = 4;
const MAX_SIDE = 1568;
const MAX_CHARS = 1_400_000;
const PART_CHARS = 48_000;
const held = [];
let timer = 0;
let nextId = 1;

function draw() {
  shots.replaceChildren(...held.map((shot) => {
    const tile = document.createElement("button");
    tile.className = "shot";
    tile.title = "Remove image";
    tile.style.backgroundImage = `url(${shot.url})`;
    tile.addEventListener("click", () => {
      held.splice(held.indexOf(shot), 1);
      send({ removeImage: shot.id });
      draw();
      box.focus();
    });
    return tile;
  }));
  document.body.classList.toggle("has-shots", held.length > 0);
}

async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  let scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  for (let quality = 0.85; ; quality -= 0.15) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", Math.max(quality, 0.4));
    if (url.length <= MAX_CHARS || canvas.width < 200) return url;
    if (quality <= 0.4) scale *= 0.7;
  }
}

async function take(files) {
  for (const file of files) {
    if (held.length >= MAX_IMAGES) break;
    if (!file.type.startsWith("image/")) continue;
    try {
      const url = await shrink(file);
      const data = url.slice(url.indexOf(",") + 1);
      const shot = { id: `i${Date.now()}-${nextId++}`, url };
      const count = Math.ceil(data.length / PART_CHARS);
      for (let index = 0; index < count; index++) {
        if (index) await new Promise((resolve) => setTimeout(resolve, 15));
        send({ image: { id: shot.id, index, count, mediaType: "image/jpeg", data: data.slice(index * PART_CHARS, (index + 1) * PART_CHARS) } });
      }
      held.push(shot);
      draw();
    } catch {}
  }
}

const imagesOf = (list) => [...(list || [])].filter((f) => f && f.type && f.type.startsWith("image/"));

box.addEventListener("paste", (event) => {
  const files = imagesOf([...(event.clipboardData?.items || [])].filter((i) => i.kind === "file").map((i) => i.getAsFile()));
  if (!files.length) return;
  event.preventDefault();
  void take(files);
});
document.addEventListener("dragover", (event) => event.preventDefault());
document.addEventListener("drop", (event) => {
  const files = imagesOf(event.dataTransfer?.files);
  if (!files.length) return;
  event.preventDefault();
  void take(files);
});
box.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(() => send({ draft: box.value.slice(0, 8000) }), 120);
});
box.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    const text = box.value.trim();
    if (!text && !held.length) return;
    clearTimeout(timer);
    send({ submit: text.slice(0, 8000) });
    box.value = "";
    held.length = 0;
    draw();
  }
});
setTimeout(() => box.focus(), 50);
