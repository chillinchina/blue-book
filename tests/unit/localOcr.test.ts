import { describe, expect, it } from "vitest";
import type { Worker } from "tesseract.js";
import { createLocalOcr } from "../../apps/server/src/ai/localOcr";

function fakeWorker(recognize: (image: Buffer) => Promise<{ data: { text: string } }>) {
  const calls = { terminated: 0, recognized: 0 };
  const worker = {
    recognize: async (image: Buffer) => {
      calls.recognized += 1;
      return recognize(image);
    },
    terminate: async () => {
      calls.terminated += 1;
      return {};
    },
  } as unknown as Worker;
  return { worker, calls };
}

describe("local OCR fallback", () => {
  it("survives an unreadable image, drops that worker, and reads the next image with a fresh worker", async () => {
    let created = 0;
    const broken = fakeWorker(async () => {
      // The real tesseract.js worker rejects with a string like this one.
      throw "Error: Error attempting to read image.";
    });
    const good = fakeWorker(async (image) => ({ data: { text: `BLUE BOOK 42\n${image.toString("utf8")}` } }));
    const ocr = createLocalOcr({
      createWorker: async () => {
        created += 1;
        return created === 1 ? broken.worker : good.worker;
      },
    });

    await expect(ocr.recognizeImageText(Buffer.from("not an image"))).rejects.toThrow("Error attempting to read image.");
    expect(broken.calls.terminated).toBe(1);

    await expect(ocr.recognizeImageText(Buffer.from("png"))).resolves.toBe("BLUE BOOK 42\npng");
    expect(created).toBe(2);
    expect(good.calls.recognized).toBe(1);
    expect(broken.calls.terminated).toBe(1);
  });

  it("times out a stuck read, terminates the worker, and recovers on the next call", async () => {
    let created = 0;
    const stuck = fakeWorker(() => new Promise(() => {}));
    const good = fakeWorker(async () => ({ data: { text: "  ready  " } }));
    const ocr = createLocalOcr({
      recognizeTimeoutMs: 25,
      createWorker: async () => {
        created += 1;
        return created === 1 ? stuck.worker : good.worker;
      },
    });

    await expect(ocr.recognizeImageText(Buffer.from("one"))).rejects.toThrow(/Local OCR timed out/);
    expect(stuck.calls.terminated).toBe(1);
    await expect(ocr.recognizeImageText(Buffer.from("two"))).resolves.toBe("ready");
    expect(created).toBe(2);
    expect(stuck.calls.terminated).toBe(1);
  });

  it("retries worker startup after a failed start or a startup timeout", async () => {
    let created = 0;
    const good = fakeWorker(async () => ({ data: { text: "OK" } }));
    const ocr = createLocalOcr({
      workerStartTimeoutMs: 25,
      createWorker: () => {
        created += 1;
        if (created === 1) return Promise.reject(new Error("model download failed"));
        if (created === 2) return new Promise<Worker>(() => {});
        return Promise.resolve(good.worker);
      },
    });

    await expect(ocr.recognizeImageText(Buffer.from("one"))).rejects.toThrow("model download failed");
    await expect(ocr.recognizeImageText(Buffer.from("two"))).rejects.toThrow(/Local OCR startup timed out/);
    await expect(ocr.recognizeImageText(Buffer.from("three"))).resolves.toBe("OK");
    expect(created).toBe(3);
    expect(good.calls.recognized).toBe(1);
  });

  it("queues concurrent images so the single worker reads them one at a time", async () => {
    const order: string[] = [];
    const worker = fakeWorker(async (image) => {
      const name = image.toString("utf8");
      order.push(`start ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push(`end ${name}`);
      return { data: { text: name.toUpperCase() } };
    });
    const ocr = createLocalOcr({ createWorker: async () => worker.worker });

    const results = await Promise.all([ocr.recognizeImageText(Buffer.from("first")), ocr.recognizeImageText(Buffer.from("second"))]);
    expect(results).toEqual(["FIRST", "SECOND"]);
    expect(order).toEqual(["start first", "end first", "start second", "end second"]);
  });
});
