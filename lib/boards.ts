// Education boards Guru supports. The chosen board is added to the tutor prompt so
// Guru uses that board's terminology and exam style. NEET is NCERT-based for everyone.

export const BOARDS = [
  { id: "telangana", label: "Telangana Intermediate (TS BIE) – BiPC/MBiPC" },
  { id: "ap", label: "Andhra Pradesh Intermediate (BIEAP) – BiPC/MBiPC" },
  { id: "cbse", label: "CBSE Class 11–12" },
  { id: "isc", label: "ISC (CISCE) Class 11–12" },
  { id: "karnataka", label: "Karnataka 1st/2nd PUC" },
  { id: "tamilnadu", label: "Tamil Nadu HSE (Class 11–12)" },
  { id: "kerala", label: "Kerala HSE (Plus One/Two)" },
  { id: "maharashtra", label: "Maharashtra HSC (Class 11–12)" },
  { id: "neet", label: "NEET only (NCERT syllabus)" },
  { id: "other", label: "Other board" },
] as const;

export type BoardId = (typeof BOARDS)[number]["id"];
export const DEFAULT_BOARD: BoardId = "telangana";

export function isBoardId(x: unknown): x is BoardId {
  return BOARDS.some((b) => b.id === x);
}

// Extra sentence appended to the system prompt for the selected board.
export function boardInstruction(id: BoardId): string {
  const label = BOARDS.find((b) => b.id === id)?.label ?? "";
  return (
    ` The student follows: ${label}. Match that board's chapter names, terminology and exam style where you know them. ` +
    "NEET is based on NCERT, so if the board's syllabus differs from NCERT, point out the difference briefly. " +
    "If you are not sure what a specific board includes, say so instead of guessing."
  );
}
