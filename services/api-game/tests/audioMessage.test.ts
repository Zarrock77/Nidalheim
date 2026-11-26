import { parseAudioClientMessage } from "../src/audioMessage.js";

describe("parseAudioClientMessage", () => {
  it("reconnait l'ordre COMMIT envoye par le client", () => {
    expect(parseAudioClientMessage("COMMIT")).toEqual({ kind: "commit" });
    expect(parseAudioClientMessage("COMMIT\n")).toEqual({ kind: "commit" });
  });

  it("ne prend pas pour un COMMIT une trame audio dont le base64 contient ces lettres", () => {
    // "COMMIT" est du base64 valide : une trame peut le porter par hasard.
    const frame = "COMMIT".padEnd(400, "A");
    const parsed = parseAudioClientMessage(frame);
    expect(parsed.kind).toBe("audio");
    expect(parsed.kind === "audio" && parsed.pcm.length).toBe(300);
  });

  it("lit audio_config", () => {
    expect(parseAudioClientMessage('{"type":"audio_config","sample_rate":48000}')).toEqual({
      kind: "audio_config",
      config: { type: "audio_config", sample_rate: 48000 },
    });
  });

  it("ignore un message court qui n'est ni un ordre ni une config", () => {
    expect(parseAudioClientMessage("ping")).toEqual({ kind: "ignored" });
    expect(parseAudioClientMessage('{"type":"inconnu"}')).toEqual({ kind: "ignored" });
  });

  it("decode une trame PCM en base64", () => {
    const pcm = Buffer.alloc(120, 7);
    expect(parseAudioClientMessage(pcm.toString("base64"))).toEqual({ kind: "audio", pcm });
  });
});
