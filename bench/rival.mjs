import { Vault } from '../dist/index.js'; import { createVault } from 'flare-redact';
const p = 'Pls check for bob.lim@abc.com.sg, NRIC S1234567D, hp 9123 4567, John Tan of Kopi Brothers Trading Pte Ltd. The customer asked about the repayment schedule and whether the branch could waive the late fee this month. ';
const t = p.repeat(3).slice(0, 500), time = f => { const v = []; for (let i = 0; i < 6000; i++) { const s = performance.now(); f(); if (i > 3000) v.push(performance.now() - s); } return v.sort((a, b) => a - b)[v.length >> 1].toFixed(3); };
console.log('500 characters: kawarimi', time(() => { const v = new Vault(); v.restore(v.swapAll([t])[0]); }), 'ms, flare-redact', time(() => { const v = createVault({ enable: ['pii', 'entities'] }); v.restore(v.redact(t)); }), 'ms');
