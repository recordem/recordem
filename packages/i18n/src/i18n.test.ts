import { expect, test } from "bun:test";
import { detect, DICTS, LOCALES, translator, type Key } from "./index";

const marks = (s: string) => (s.match(/\{\w+\}|<\/?\w>/g) ?? []).sort();

test("every language fills in the same values and marks as English", () => {
  for (const l of LOCALES) {
    expect(Object.keys(DICTS[l])).toEqual(Object.keys(DICTS.en));
    for (const k of Object.keys(DICTS.en) as Key[]) {
      expect(DICTS[l][k], `${l}.${k}`).toBeTruthy();
      expect(marks(DICTS[l][k]), `${l}.${k}`).toEqual(marks(DICTS.en[k]));
    }
  }
});

test("picks the first language it has", () => {
  expect(detect(["fr-CA", "pt-PT", "en"])).toBe("pt");
  expect(detect("es-MX,es;q=0.9,en;q=0.8")).toBe("es");
  expect(detect("de")).toBe("en");
  expect(detect(null)).toBe("en");
});

test("counts, dates and weeks read as each language writes them", () => {
  const [en, pt, es] = LOCALES.map(translator) as [ReturnType<typeof translator>, ReturnType<typeof translator>, ReturnType<typeof translator>];
  expect([0, 1, 2].map((n) => pt.tn("meetings", n))).toEqual(["0 reuniões", "1 reunião", "2 reuniões"]);
  const d = new Date(2026, 11, 17, 13, 15);
  expect(en.time(d).replace(/\s/g, " ")).toBe("1:15 PM");
  expect(pt.time(d)).toBe("13:15");
  expect(pt.day(d)).toBe("quinta-feira, 17 de dezembro");
  expect(en.weekdays().join("")).toBe("SMTWTFS");
  expect(es.weekdays()[0]).toBe("L");
  expect(pt.when(d, new Date(2026, 11, 18))).toBe("Ontem, 13:15");
  expect(en.names(["Ana"])).toBe("Ana");
  expect(en.names(["Ana", "Bruno"])).toBe("Ana, Bruno");
});
