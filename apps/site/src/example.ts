// The made-up meeting the page shows: who speaks and when, in seconds. What they say is in each language's content
// file, one text per line of this list (the type there asks for exactly as many).
export type Person = "you" | "ana" | "bruno" | "carla";

export const SAID = [
  ["ana", 2, 9], ["you", 11, 15], ["ana", 18, 26], ["bruno", 28, 39], ["you", 41, 44], ["bruno", 47, 54],
  ["carla", 56, 62], ["ana", 65, 72], ["carla", 74, 81], ["you", 82, 88], ["ana", 91, 99], ["carla", 101, 106],
  ["bruno", 108, 119], ["you", 121, 125], ["bruno", 128, 132], ["you", 134, 140], ["bruno", 141, 145], ["ana", 147, 152],
  ["you", 154, 157], ["ana", 160, 166], ["carla", 168, 174], ["you", 176, 179], ["bruno", 181, 183],
] as const satisfies readonly (readonly [Person, number, number])[];
export const TOTAL = 185;

type Texts<T extends readonly unknown[]> = { readonly [K in keyof T]: string };
/** One text per line of SAID. */
export type Lines = Texts<typeof SAID>;

/** Lines other parts of the page point at. */
export const QUESTION = 1, ANSWER = 2, PILOT = 11, RELEASE = 14;

export const NAMES: Record<Exclude<Person, "you">, string> = { ana: "Ana Souza", bruno: "Bruno Lima", carla: "Carla Dias" };
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
