import assert from "node:assert/strict";
import test from "node:test";
import { isHttpUrl } from "../lib/http-url";
import { createEventSchema, updateEventSchema } from "../lib/validations";

test("event registration URLs allow only HTTP(S) and optional empty values", () => {
  const registrationUrlSchema = createEventSchema.shape.registrationUrl;

  assert.equal(registrationUrlSchema.safeParse("").success, true);
  assert.equal(registrationUrlSchema.safeParse("https://events.example/join").success, true);
  assert.equal(registrationUrlSchema.safeParse("http://events.example/join").success, true);
  assert.equal(registrationUrlSchema.safeParse("javascript:alert(1)").success, false);
  assert.equal(registrationUrlSchema.safeParse("data:text/html,test").success, false);
  assert.equal(
    updateEventSchema.safeParse({ registrationUrl: "javascript:alert(1)" }).success,
    false
  );
});

test("client-side URL guard rejects invalid and executable schemes", () => {
  assert.equal(isHttpUrl("https://events.example/join"), true);
  assert.equal(isHttpUrl("javascript:alert(1)"), false);
  assert.equal(isHttpUrl("data:text/html,test"), false);
  assert.equal(isHttpUrl("not a URL"), false);
});
