// SPDX-License-Identifier: MPL-2.0
// Run with the published Spectrum WASM, the preview WASM and pinned Lib/bisect.py.
// Report misses without erasing them. These are content checks, never participant scores.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { equal } from "node:assert/strict";
import { loadKernel } from "./wasm-client.mjs";

const [base, preview, external] = process.argv.slice(2);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const source = await readFile(external, "utf8");
equal(digest(source), "f1cf7b85fc36b5da249813fc5ab97d9464f8cc1bc817f7146206fa2713e35999");
const files = await Promise.all(["main.py","helpers.py"].map(async path => ({
  path, source: (await readFile(new URL("../tests/fixtures/python/"+path,import.meta.url),"utf8")).replaceAll("\r\n","\n"),
})));
const results = [];
for (const [name, wasm] of [["Spectrum",base],["development",preview]]) {
  const call = await loadKernel(wasm);
  const observations = [];
  const measure = (language, scale, dimension, question, predicate) => {
    let status;
    try { status = predicate() ? "PASS" : "FAILED"; } catch { status = "FAILED"; }
    observations.push({ language, scale, dimension, question, status });
  };
  const explain = (language,path,scale,line,column=0) => {
    const anchor=call("learning/inspect",{path,scale,line,column,unit:"utf8_byte"});
    return call("learning/explain",{anchor,language,depth:1});
  };
  call("session/new",{repository:"fixture",revision:"local"});
  call("session/add",{files});
  call("session/finish",{resolution:1});
  for (const lang of ["en","zh"]) {
    measure(lang,"architecture","impact","Does the lead identify the importer of helpers.py?",() =>
      explain(lang,"helpers.py","architecture",1).summary.includes("main.py"));
    measure(lang,"architecture","citations","Is the reverse link backed by the import in main.py?",() =>
      explain(lang,"helpers.py","architecture",1).sections.some(s=>s.id==="dependencies" &&
        s.evidence.some(e=>e.path==="main.py" && [1,2].includes(e.start_line))));
    measure(lang,"architecture","relevance","Does the outgoing direction name helpers.py?",() =>
      explain(lang,"main.py","architecture",1).summary.includes("helpers.py"));
    measure(lang,"token","correctness","Does the declaration select calculate at its exact bytes?",() => {
      const anchor=call("learning/inspect",{path:"main.py",scale:"token",line:4,column:4,unit:"utf8_byte"});
      return anchor.symbol?.name==="calculate" && anchor.primary.start_line===4 &&
        files[0].source.slice(anchor.primary.start_byte,anchor.primary.end_byte)==="calculate";
    });
    measure(lang,"block","completeness","Are both return lines visible for calculate?",() => {
      const parts=explain(lang,"main.py","block",4).presentation.parts;
      return [6,7].every(line=>parts.some(p=>p.kind==="output" && p.span.start_line===line));
    });
  }
  call("session/reset");
  const path="Lib/bisect.py";
  call("learning/session/open",{repository:"python/cpython",revision:"0fb18b02c8ad56299d6a2910be0bab8ad601ef24",file:{path,source}});
  for (const lang of ["en","zh"]) {
    measure(lang,"line","correctness","Does the midpoint assignment read both bounds and write mid?",() => {
      const parts=explain(lang,path,"line",42).presentation.parts;
      return [["read","lo"],["read","hi"],["write","mid"]].every(([kind,text]) =>
        parts.some(p=>p.kind===kind && p.text===text && p.span.start_line===42 &&
          Buffer.from(source).subarray(p.span.start_byte,p.span.end_byte).toString()===text));
    });
  }
  const file={path:"review.ts",source:"function helper() {return 1;}\nexport function load() {return helper();}\n"};
  call("learning/session/open",{repository:"fixture",revision:"example",file});
  for (const lang of ["en","zh"]) {
    measure(lang,"file","relevance","Does the lead point to the exported function on line 2?",() => {
      const answer=explain(lang,file.path,"file",1);
      return /load/.test(answer.summary) && /(?:line|L|第)\s*2(?:\b|行)/i.test(answer.summary) &&
        answer.presentation.parts.some(p => p.kind==="export" && p.text==="load" && p.span.start_line===2);
    });
  }
  call("learning/session/open",{repository:"fixture",revision:"partial",
    file:{path:"partial.py",source:"result = callback()\n",complete:false,observedRanges:[{start_line:1,end_line:1}]}});
  for (const lang of ["en","zh"]) {
    measure(lang,"line","uncertainty","Does partial coverage produce an explicit warning?",() =>
      explain(lang,"partial.py","line",1).presentation.uncertainties.some(w=>/incomplete|部分|缺失/i.test(w)));
  }
  observations.push({dimension:"clarity",question:"Can a new reader explain and transfer the idea?",status:"NOT_VERIFIED"});
  results.push({name,wasm_sha256:digest(await readFile(wasm)),observations});
}
console.log(JSON.stringify(results,null,2));
