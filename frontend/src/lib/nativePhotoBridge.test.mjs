import test from "node:test";
import assert from "node:assert/strict";
import {
  base64PhotoToFile,
  isFlutterApkBridgeAvailable,
  pickNativePhotos,
  pickPhotosOrFallback,
} from "./nativePhotoBridge.ts";

function setMockWindow(win) {
  if (win === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = win;
  }
}

test("isFlutterApkBridgeAvailable detects flutter_inappwebview.callHandler", () => {
  setMockWindow(undefined);
  assert.equal(isFlutterApkBridgeAvailable(), false);

  setMockWindow({});
  assert.equal(isFlutterApkBridgeAvailable(), false);

  setMockWindow({ flutter_inappwebview: {} });
  assert.equal(isFlutterApkBridgeAvailable(), false);

  setMockWindow({ flutter_inappwebview: { callHandler: async () => ({}) } });
  assert.equal(isFlutterApkBridgeAvailable(), true);

  setMockWindow(undefined);
});

test("base64PhotoToFile decodes raw and data-URI base64 into File", async () => {
  const rawBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const b64 = Buffer.from(rawBytes).toString("base64");

  const file1 = base64PhotoToFile({ name: "sku-01.jpg", mimeType: "image/jpeg", base64: b64 });
  assert.ok(file1 instanceof File);
  assert.equal(file1.name, "sku-01.jpg");
  assert.equal(file1.type, "image/jpeg");
  const ab1 = new Uint8Array(await file1.arrayBuffer());
  assert.deepEqual(Array.from(ab1), Array.from(rawBytes));

  const file2 = base64PhotoToFile({
    name: "",
    mimeType: "image/png",
    base64: `data:image/png;base64,${b64}`,
  });
  assert.ok(file2 instanceof File);
  assert.ok(file2.name.endsWith(".png"));
  assert.equal(file2.type, "image/png");

  assert.equal(base64PhotoToFile({ name: "empty.jpg", mimeType: "image/jpeg", base64: "" }), null);
});

test("pickNativePhotos returns null when bridge unavailable or throws", async () => {
  setMockWindow(undefined);
  assert.equal(await pickNativePhotos({ category: "product" }), null);

  setMockWindow({
    flutter_inappwebview: {
      callHandler: async () => {
        throw new Error("handler not registered");
      },
    },
  });
  assert.equal(await pickNativePhotos({ category: "product" }), null);

  setMockWindow(undefined);
});

test("pickNativePhotos returns [] when cancelled and File[] when confirmed", async () => {
  const calls = [];
  const sampleB64 = Buffer.from("hello-photo").toString("base64");

  setMockWindow({
    flutter_inappwebview: {
      callHandler: async (name, arg) => {
        calls.push({ name, arg });
        if (arg.category === "packing") {
          return { cancelled: true, files: [] };
        }
        return {
          cancelled: false,
          files: [{ name: "box_1.jpg", mimeType: "image/jpeg", base64: sampleB64 }],
        };
      },
    },
  });

  const cancelled = await pickNativePhotos({ title: "上传装箱图", category: "packing", multiple: true });
  assert.deepEqual(cancelled, []);
  assert.equal(calls[0].name, "yaerpPickPhotos");
  assert.equal(calls[0].arg.category, "packing");

  const picked = await pickNativePhotos({ title: "上传产品图", category: "product", multiple: false });
  assert.ok(Array.isArray(picked));
  assert.equal(picked.length, 1);
  assert.equal(picked[0].name, "box_1.jpg");
  assert.equal(calls[1].arg.maxCount, 1);

  setMockWindow(undefined);
});

test("pickPhotosOrFallback does not trigger fallback on native cancel", async () => {
  let fallbackCalled = 0;
  let pickedCount = 0;

  setMockWindow({
    flutter_inappwebview: {
      callHandler: async () => ({ cancelled: true, files: [] }),
    },
  });

  await pickPhotosOrFallback(
    { category: "inspection" },
    (files) => {
      pickedCount += files.length;
    },
    () => {
      fallbackCalled += 1;
    },
  );
  assert.equal(fallbackCalled, 0);
  assert.equal(pickedCount, 0);

  // Without bridge -> fallback MUST fire
  setMockWindow(undefined);
  await pickPhotosOrFallback(
    { category: "inspection" },
    (files) => {
      pickedCount += files.length;
    },
    () => {
      fallbackCalled += 1;
    },
  );
  assert.equal(fallbackCalled, 1);
  assert.equal(pickedCount, 0);
});
