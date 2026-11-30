import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertBookingTransition, canTransitionBookingStatus } from "../src/lib/booking-rules";

describe("Booking Status Transitions", () => {
  it("permits valid forward lifecycle transitions", () => {
    assert.equal(canTransitionBookingStatus("requested", "matching"), true);
    assert.equal(canTransitionBookingStatus("matching", "accepted"), true);
    assert.equal(canTransitionBookingStatus("accepted", "on_the_way"), true);
    assert.equal(canTransitionBookingStatus("on_the_way", "arrived"), true);
    assert.equal(canTransitionBookingStatus("arrived", "work_started"), true);
    assert.equal(canTransitionBookingStatus("work_started", "completed"), true);
  });

  it("blocks invalid shortcuts or regressions", () => {
    assert.equal(canTransitionBookingStatus("accepted", "completed"), false);
    assert.equal(canTransitionBookingStatus("completed", "cancelled"), false);
    assert.equal(canTransitionBookingStatus("work_started", "cancelled"), false);
    assert.throws(() => assertBookingTransition("requested", "completed"));
  });
});
