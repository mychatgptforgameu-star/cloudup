// planner/features/diary-const.js — shared constants of the diary feature (Main). Pure data, node-safe.

export const MOODS = [
  { value: "happy", label: "ดีใจ", emoji: "😄" },
  { value: "good", label: "ดี", emoji: "🙂" },
  { value: "meh", label: "เฉยๆ", emoji: "😐" },
  { value: "sad", label: "เศร้า", emoji: "😢" },
  { value: "angry", label: "หงุดหงิด", emoji: "😠" },
];
export const DEFAULT_MOOD = "meh";

// Page backgrounds; CSS class `dy-bg-<value>` (defined in diary-editor.css, reused by list cards).
export const BGS = [
  { value: "blue", label: "ฟ้า" },
  { value: "pink", label: "ชมพู" },
  { value: "yellow", label: "เหลือง" },
  { value: "mint", label: "มิ้นต์" },
  { value: "cream", label: "ครีม" },
  { value: "lilac", label: "ม่วง" },
  { value: "lines", label: "เส้นบรรทัด" },
  { value: "grid", label: "ตาราง" },
  { value: "dots", label: "จุด" },
  { value: "stripes", label: "ลายทาง" },
];
export const DEFAULT_BG = "blue";

export const INK = [
  { value: "#4a3a33", label: "น้ำตาล" },
  { value: "#2f5d9e", label: "น้ำเงิน" },
  { value: "#c2456b", label: "ชมพู" },
  { value: "#3f7d4a", label: "เขียว" },
  { value: "#8a5cc2", label: "ม่วง" },
  { value: "#d9822b", label: "ส้ม" },
];
export const SIZES = [
  { value: "s", label: "เล็ก", px: 15 },
  { value: "m", label: "กลาง", px: 17 },
  { value: "l", label: "ใหญ่", px: 21 },
];
export const ALIGNS = [
  { value: "left", label: "ชิดซ้าย" },
  { value: "center", label: "กึ่งกลาง" },
  { value: "right", label: "ชิดขวา" },
];
export const DEFAULT_STYLE = { size: "m", color: "#4a3a33", bold: false, align: "left" };

// Felt stickers: art file `planner/art/st-<name>.webp`, emoji = fallback when the file fails.
export const STICKERS = [
  { name: "miso", emoji: "🐶" }, // owner's dogs (photo stickers): Miso
  { name: "sarang", emoji: "🐩" }, // Sarang
  { name: "pets", emoji: "🐶" }, // both together
  { name: "pets-hat", emoji: "🐶" },
  { name: "heart", emoji: "💗" },
  { name: "star", emoji: "⭐" },
  { name: "sun", emoji: "☀️" },
  { name: "rain", emoji: "🌧️" },
  { name: "flower", emoji: "🌸" },
  { name: "coffee", emoji: "☕" },
  { name: "cake", emoji: "🍰" },
  { name: "cat", emoji: "🐱" },
  { name: "dog", emoji: "🐶" },
  { name: "gift", emoji: "🎁" },
  { name: "music", emoji: "🎵" },
  { name: "rainbow", emoji: "🌈" },
];

export const EMOJIS = [
  "😀", "😄", "😊", "🥰", "😍", "😘", "😎", "🤩", "🥳", "😌",
  "😐", "🤔", "😴", "😢", "😭", "😡", "😱", "🤒", "😷", "🙏",
  "👍", "👏", "💪", "✌️", "❤️", "💔", "✨", "🔥", "🎉", "🌸",
  "☀️", "🌧️", "🌈", "⭐", "🍰", "☕", "🍜", "🐶", "🐱", "✈️",
];

export const LIST_PREFIX = { bullet: "• ", check: "☐ ", checked: "☑ " };
export const MAX_IMAGES_PER_PICK = 10;
export const MAX_RECORD_SECONDS = 300;
