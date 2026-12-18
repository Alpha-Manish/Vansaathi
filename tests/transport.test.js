import test from "node:test";
import assert from "node:assert/strict";
import { initialState, routeStops, routePoints, pointAt, transition } from "../src/domain/transport.js";

const today = () => initialState("2026-12-09");
const skip = (state, id, skips, note = "") => transition(state, { type:"notice", id, skips, note, now:100 });
const stops = (state, trip) => routeStops(state, trip).map(s=>s.id);

test("skipping one rider preserves a shared stop; skipping both removes it for that trip only", () => {
 let s = skip(today(),"tara",["pickup"]);
 assert.deepEqual(routeStops(s,"pickup")[0].riders,["arav"]);
 s = skip(s,"arav",["pickup"]);
 assert.deepEqual(stops(s,"pickup"),["lake","park"]);
 assert.deepEqual(stops(s,"dropoff"),["park","lake","cedar"]);
});
test("a driver sees each notice independently and a changed note needs a new acknowledgment", () => {
 let s = skip(today(),"tara",["pickup","dropoff"],"Absent");
 s = transition(s,{type:"seen",id:"tara",trip:"pickup",now:200});
 assert.equal(s.notices.tara.pickup.seen,200);
 assert.equal(s.notices.tara.dropoff.seen,null);
 assert.equal(skip(s,"tara",["pickup","dropoff"],"Absent").notices.tara.pickup.seen,200);
 assert.equal(skip(s,"tara",["pickup","dropoff"],"New note").notices.tara.pickup.seen,null);
 assert.deepEqual(skip(s,"tara",[]).notices.tara,{});
});
test("morning ends at school and afternoon starts at school", () => {
 const s=today();
 assert.equal(routePoints(s,"pickup").at(-1).id,"school");
 assert.equal(routePoints(s,"dropoff")[0].id,"school");
 assert.deepEqual(pointAt([{x:0,y:0},{x:9,y:18}],4),{x:4,y:8});
 assert.deepEqual(pointAt([{x:0,y:0},{x:9,y:18}],40),{x:9,y:18});
});
test("one active trip at a time; ending prevents further GPS updates", () => {
 let s = transition(today(),{type:"start",trip:"pickup",now:300});
 assert.equal(s.trips.pickup.phase,"active");
 assert.equal(transition(s,{type:"start",trip:"dropoff",now:350}),s);
 s = transition(s,{type:"tick",trip:"pickup",now:400});
 assert.equal(s.trips.pickup.tick,1);
 assert.equal(s.trips.pickup.updated,400);
 s = transition(s,{type:"end",trip:"pickup",now:500});
 assert.equal(s.trips.pickup.phase,"ended");
 assert.equal(transition(s,{type:"tick",trip:"pickup",now:600}),s);
 assert.equal(transition(s,{type:"start",trip:"dropoff",now:700}).trips.dropoff.phase,"active");
});
test("a trip with no riders cannot start and has no simulated points", () => {
 let s=today();
 for(const id of ["tara","arav","nina","kabir"]) s=skip(s,id,["pickup"]);
 assert.deepEqual(routePoints(s,"pickup"),[]);
 assert.equal(transition(s,{type:"start",trip:"pickup",now:400}),s);
});
