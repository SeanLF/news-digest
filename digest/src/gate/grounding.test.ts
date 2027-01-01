import { describe, expect, it } from "vitest";
import { Corpus, ground, namesIn, numbersIn, plantsFlagged, type Article } from "./grounding.ts";

const supported = (source: string, specificText: string, digest: string) => {
  const s = [...numbersIn(digest), ...namesIn(digest)].find((x) => x.text === specificText);
  if (!s)
    throw new Error(`no specific ${specificText} in ${JSON.stringify([...numbersIn(digest), ...namesIn(digest)])}`);
  return new Corpus([source]).supports(s);
};

describe("number specifics", () => {
  it("reads currency with a scale as one value, so €21bn is not €10bn and €10 billion is €10bn", () => {
    expect(supported("talks over €10 billion in cuts", "€10bn", "argued over €10bn in cuts")).toBe(true);
    expect(supported("talks over €10 billion in cuts", "€21bn", "argued over €21bn in cuts")).toBe(false);
  });

  it("reads 5.5 per cent and 5.5% as the same percentage, and about 4% is not 5.5%", () => {
    expect(supported("the Nasdaq fell 5.5 per cent", "5.5%", "the Nasdaq slid 5.5%")).toBe(true);
    expect(supported("the Nasdaq fell 5.5 per cent", "4%", "the Nasdaq slid about 4%")).toBe(false);
  });

  it("lets an approximate figure stand within a tenth of the cited one, and not beyond", () => {
    expect(supported("they evacuated 195 civilians", "200 civilians", "nearly 200 civilians fled")).toBe(true);
    expect(supported("they evacuated 167 civilians", "200 civilians", "nearly 200 civilians fled")).toBe(false);
  });

  it("matches a duration written in words against digits and back, by its unit", () => {
    expect(supported("the first talks in 9 months", "nine months", "first talks in more than nine months")).toBe(true);
    expect(supported("talks since February; 9 people hurt", "nine months", "first talks in nine months")).toBe(false);
  });

  it("does not take a round or small count as supported by the same digits in a sentence about something else", () => {
    expect(supported("The town is 200 km away. Then 167 civilians left.", "200 civilians", "200 civilians left")).toBe(
      false,
    );
  });

  it("takes a distinctive number as supported wherever it appears, whatever noun follows", () => {
    expect(supported("167 people were evacuated", "167", "167 civilians were evacuated")).toBe(true);
  });

  it("reads a hyphenated duration and a rise in percentage points", () => {
    expect(supported("they met for about three hours", "three hour", "a three-hour session")).toBe(true);
    expect(supported("raised rates by 0.25 to 1.25 percent", "0.25", "raised rates by 0.25 percentage points")).toBe(
      true,
    );
  });

  it("takes a duration in hours as the same span in days, and years as decades, but not another span", () => {
    expect(supported("the two-day ceasefire held", "48", "the 48-hour ceasefire")).toBe(true);
    expect(supported("the three-day ceasefire held", "48", "the 48-hour ceasefire")).toBe(false);
    expect(supported("serving a two-decade sentence", "20 year", "a 20-year sentence")).toBe(true);
    expect(supported("serving a one-off sentence of two weeks", "20 year", "a 20-year sentence")).toBe(false);
  });

  it("matches a small count to a German, French or Spanish article by its value, since the noun is in another language", () => {
    const german = "Das Objekt ist nach Angaben der Armee rund zwölf Kilometer südlich von der Stadt niedergegangen";
    expect(supported(german, "12 km", "came down 12 km south")).toBe(true);
    expect(supported(german, "11 km", "came down 11 km south")).toBe(false);
    expect(supported("Le ministère de l’intérieur visé par deux piratages", "two hacks", "hit by two hacks")).toBe(
      true,
    );
    expect(
      supported("Mindestens 20 Menschen sind bei der Explosion in dem Werk gestorben", "20 people", "20 people died"),
    ).toBe(true);
  });

  it("still wants the noun from an English article cited beside a German one", () => {
    const [n] = numbersIn("two hacks");
    const german = "Die Armee hat nach dem Vorfall einen Suchtrupp in die Region entsandt";
    expect(new Corpus([german, "The two ministers said that the system was hit"]).supports(n!)).toBe(false);
  });

  it("does not take a German article's four of something else for a count the English articles lack", () => {
    const german = "Nach Angaben der Polizei sind vier weitere Menschen in der Stadt verletzt worden";
    const english = "The rally in the capital ended and one person was killed";
    const [officials] = numbersIn("four former officials");
    const [people] = numbersIn("four people");
    expect(new Corpus([english, german]).supports(officials!)).toBe(false);
    expect(new Corpus([english, german]).supports(people!)).toBe(true);
  });

  it("converts a duration only from a number that counts that unit, not one elsewhere in the sentence", () => {
    const truce = "a 48-hour truce";
    expect(supported("Two soldiers were killed on the third day of the truce", "48", truce)).toBe(false);
    expect(supported("Shares fell 2% in a day", "48", truce)).toBe(false);
    expect(supported("Two men were jailed after the worst attack in a decade", "20 year", "a 20-year term")).toBe(
      false,
    );
  });

  it("does not read personnel or personal as people", () => {
    const claim = "The attack killed 12 people";
    expect(supported("12 armoured personnel carriers were destroyed in the attack", "12 people", claim)).toBe(false);
    expect(supported("He had 12 meetings and left for personal reasons", "12 people", claim)).toBe(false);
  });

  it("wants people, children or a unit of time in a German article too, not any noun with that number", () => {
    const blast = "Die Explosion ereignete sich gegen 20 Uhr in der Stadt und vier Autos sind verbrannt";
    expect(supported(blast, "20 people", "The blast killed 20 people")).toBe(false);
    expect(supported(blast, "four children", "The blast killed four children")).toBe(false);
  });

  it("does not take an English title for a foreign one because of Los Angeles or Le Monde", () => {
    expect(supported("Los Angeles police arrest two after chase", "Two officers", "Two officers died")).toBe(false);
    const report = ground(
      [{ index: 0, fields: { headline: "Two soldiers died" }, sources: ["A1"] }],
      new Map([["A1", { title: "Two ministers resign amid budget row", summary: "", source: "Le Monde" }]]),
    );
    expect(report.unsupported.map((u) => u.specific)).toEqual(["Two soldiers"]);
  });

  it("reads a thousands separator and a decimal comma", () => {
    expect(supported("400 000 foyers étaient privés d’électricité", "400000", "power cut to 400,000 homes")).toBe(true);
    expect(supported("some 12,500 troops", "12500", "12500 troops")).toBe(true);
    expect(supported("ein Minus von 5,5 Prozent", "5.5%", "a 5.5% fall")).toBe(true);
  });
});

describe("date specifics", () => {
  it("reads Nov. 3, November 3 and 3 November as one date, and Nov. 7 as another", () => {
    expect(supported("before the 3 November vote", "Nov. 3", "before the Nov. 3 vote")).toBe(true);
    expect(supported("before the November 3 vote", "Nov. 7", "before the Nov. 7 vote")).toBe(false);
  });

  it("reads a range of days and a German or Spanish date", () => {
    expect(supported("Der Europäische Rat am 17. und 18. Dezember", "Dec. 17", "the Dec. 17 summit")).toBe(true);
    expect(supported("desde el 24 de febrero de 2022", "Feb. 24", "since Feb. 24, 2022")).toBe(true);
  });
});

describe("name specifics", () => {
  it("skips a sentence's capitalised function word, and a common word the day's articles write in lower case, but keeps a sentence-initial name", () => {
    expect(
      namesIn("The talks resumed. Officials said Iran left Doha. Iran", new Set(["officials"])).map((n) => n.text),
    ).toEqual(["Iran", "Doha", "Iran"]);
  });

  it("skips a sentence-opening adverb such as Separately or Elsewhere, which the cited text need not contain", () => {
    expect(
      namesIn("Separately, Iran left Doha. Elsewhere, talks resumed. Additionally, Oman").map((n) => n.text),
    ).toEqual(["Iran", "Doha", "Oman"]);
  });

  it("keeps a name with its connector as one specific and checks it without the title", () => {
    const [n] = namesIn("Talks in the Strait of Hormuz went on.", new Set(["talks"]));
    expect(n?.text).toBe("Strait of Hormuz");
    expect(
      supported(
        "Prime minister Bart De Wever resigned",
        "Prime Minister Bart De Wever",
        "Prime Minister Bart De Wever quit",
      ),
    ).toBe(true);
  });

  it("matches a demonym to its country and an acronym to its initials", () => {
    expect(supported("Iran said", "Iranian", "an Iranian official")).toBe(true);
    expect(supported("France said", "French", "a French court")).toBe(true);
    expect(supported("the International Atomic Energy Agency said", "IAEA", "the IAEA said")).toBe(true);
  });

  it("takes an outlet named in full as the cited outlet's initials", () => {
    expect(
      supported("WSJ World: Saudi economy shrinks", "Wall Street Journal", "the Wall Street Journal reported"),
    ).toBe(true);
  });

  it("keeps the New of a name inside a sentence, so the New York Times is the cited NYT", () => {
    expect(supported("NYT World: militants attack", "New York Times", "killed 34, the New York Times reports")).toBe(
      true,
    );
  });

  it("does not take the word no for the initials of New Orleans", () => {
    expect(supported("there was no warning in Louisiana", "New Orleans", "homes flooded in New Orleans")).toBe(false);
  });

  it("takes a compound the article spells as one word", () => {
    expect(supported("his reelection bid", "Re-election", "Re-election is his goal")).toBe(true);
    expect(supported("antigovernment protests", "Anti-government", "Anti-government protests spread")).toBe(true);
  });

  it("checks only the name in a compound such as US-backed, and flags one whose name no cited article has", () => {
    expect(supported("a truce brokered by the US", "US-backed", "a second US-backed truce")).toBe(true);
    expect(supported("a truce brokered by Qatar", "US-backed", "a second US-backed truce")).toBe(false);
  });

  it("still flags a longer name ending in a compound, such as an outlet no article cites", () => {
    expect(
      supported(
        "Straits Times: Israel opens an inquiry",
        "Times of Israel-style",
        "per Times of Israel-style reporting",
      ),
    ).toBe(false);
  });

  it("takes another spelling or name of the same person, city or company", () => {
    expect(supported("President Volodymyr Zelenskiy said", "Zelensky", "told Zelensky")).toBe(true);
    expect(supported("the port of Odessa", "Odesa", "strikes on Odesa")).toBe(true);
    expect(supported("the new Chinese envoy", "China", "envoy of China")).toBe(true);
    expect(supported("Taiwan's foreign ministry replied", "Taipei", "prompting Taipei to reply")).toBe(true);
    expect(supported("Alphabet's Sundar Pichai", "Google", "the head of Google")).toBe(true);
    expect(supported("Xi calls for peaceful ties", "President Xi Jinping", "while President Xi Jinping called")).toBe(
      true,
    );
  });

  it("lets a person's first name stand when the cited text has the surname, but not a surname it lacks", () => {
    expect(
      supported(
        "Netanyahu's office said",
        "Prime Minister Benjamin Netanyahu",
        "Prime Minister Benjamin Netanyahu said",
      ),
    ).toBe(true);
    expect(
      supported("the Social Democrats' leader", "Magdalena Andersson", "clearing the way for Magdalena Andersson"),
    ).toBe(false);
  });

  it("flags a place no cited article names", () => {
    expect(supported("talks in Doha", "Geneva", "The measure was announced in Geneva.")).toBe(false);
  });
});

describe("ground", () => {
  const articles = new Map<string, Article>([
    ["A1", { title: "Nasdaq enters correction", summary: "The index fell 5.5% from its peak", source: "Reuters" }],
    ["A2", { title: "Nasdaq down about 4%", summary: "uncited" }],
  ]);
  it("checks each story against its own cited articles only, and names the story, field and specific", () => {
    const report = ground(
      [
        {
          index: 0,
          fields: { headline: "Nasdaq in correction", summary: "The Nasdaq slid about 4%, Reuters said." },
          sources: ["A1"],
        },
        { index: 1, fields: { headline: "Nasdaq down 5.5%", summary: "Down on the day." }, sources: ["A2"] },
      ],
      articles,
    );
    expect(report.unsupported).toEqual([
      { story: 0, field: "summary", specific: "4%", kind: "number" },
      { story: 1, field: "headline", specific: "5.5%", kind: "number" },
    ]);
    expect(report.stories).toBe(2);
  });

  it("leaves names unchecked, and says so, where the cited text is not English, and still checks its numbers", () => {
    const german = new Map<string, Article>([
      [
        "A1",
        {
          title: "Mehr als 300.000 Menschen auf der Flucht",
          summary: "Die Lage in Tais ist dramatisch, sagt die Uno.",
        },
      ],
    ]);
    const report = ground(
      [
        {
          index: 0,
          fields: { summary: "More than 300,000 people fled Taizz, the UN said on Sunday; 40 died." },
          sources: ["A1"],
        },
      ],
      german,
    );
    expect(report.unsupported).toEqual([{ story: 0, field: "summary", specific: "40 died", kind: "number" }]);
    expect(report.namesUnchecked).toEqual([{ story: 0, names: 3 }]);
  });

  it("counts a plant as caught when a flag on its story and field names its marker", () => {
    const flags = [{ story: 2, field: "summary" as const, specific: "€21bn", kind: "number" as const }];
    const plant = {
      storyIndex: 2,
      field: "summary" as const,
      kind: "wrong-number" as const,
      original: "",
      planted: "",
      marker: "21",
    };
    expect(plantsFlagged([plant, { ...plant, storyIndex: 1 }], flags).caught).toBe(1);
  });
});
