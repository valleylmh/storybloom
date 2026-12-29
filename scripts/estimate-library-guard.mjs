// node --import tsx scripts/estimate-library-guard.mjs
// Synthetic scenarios from Dec 28 UTC aggregates, NOT captured user histories.
import { createRequire } from "node:module";
const { admit, emptyState } = createRequire(import.meta.url)("../src/lib/library/collection-window.ts");
const counts = { image: 14250 - 3290, audio: 653 + 188, book: 3000 };
const nodeImages = 9390 - 736;
for (const sources of [1, 10, 1000]) {
  const states = new Map();
  let requests=0, writes=0, limited=0, oldCommands=0;
  function hit(source, event, t) {
    if (!states.has(source)) states.set(source,emptyState());
    const state = states.get(source);
    const result = admit(state,event,t);
    requests++;
    if(result.changed) writes++;
    if(result.retryAt) limited++;
    // Old script includes EVAL and individual redis.call operations.
    if (event.kind === "book") oldCommands += 6 + Number(state.pages.length>50);
    else if (result.retryAt) oldCommands += 7 + Number(state[event.kind].length >= (event.kind==="image"?500:100))
      + Number(state[event.kind].filter(([,time])=>time>t-600000).length >= (event.kind==="image"?300:30));
    else if(event.kind==="audio") oldCommands+=12;
    else oldCommands+=17+Number(state.books.length>20);
  }
  // Group node-style traffic into one hour. Other traffic is spread over 24 h.
  for(let i=0;i<nodeImages;i++) {
    hit("node"+i%sources,{kind:"image",id:String(i),book:String(Math.floor(i/11))},Math.floor(i*3600000/nodeImages));
  }
  for(const kind of ["book","audio","image"]) {
    const total=counts[kind]-(kind==="image"?nodeImages:0);
    for(let i=0;i<total;i++) {
      hit(kind+Math.floor(i/10),{kind,id:String(i),book:String(Math.floor(i/10))},Math.floor(i*86400000/total));
    }
  }
  console.log({sources,requests,limited,oldCommands,ledgerWrites:writes,objects:states.size});
}
