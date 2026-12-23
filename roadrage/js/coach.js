// Teaches the controls while you drive, one thing at a time, worded for the device in use. Also short tips when something new comes up.
const K = (...a) => a.map((k) => `<kbd>${k}</kbd>`).join(' '), B = (t) => `<em>${t}</em>`;
const by = (key, touch, pad) => ({ key, touch, pad });

export class Coach {
  constructor(api) { this.a = api; this.el = api.el; this.i = -1; this.t = 0; this.acc = 0; this.done = 0; this.tipT = 0; this.queue = []; this.html = '';
    const tilt = () => api.tilt(); this.steps = [
      { title: 'Gasa', text: by(`Håll ${K('W')} eller ${K('↑')}`, `Håll höger tumme på ${B('GAS')}`, `Håll ${K('RT')}`), ok: (p) => p.speed > 9 },
      { title: 'Sväng', text: by(`${K('A')} ${K('D')} eller ${K('←')} ${K('→')}`, () => (tilt() ? 'Vrid telefonen som en ratt' : api.stick() ? 'Dra joysticken åt sidan med vänster tumme' : 'Dra tummen i sidled medan du gasar'), 'Vänster spak'), hold: 0.7, ok: (p) => Math.abs(p.steer) > 0.35 && p.speed > 4 },
      { title: 'Få ställ', text: by(`Håll ${K('S')} medan du svänger`, `Håll ${B('BROMS')} medan du svänger`, `Håll ${K('LT')} medan du svänger`), sub: 'Håll kvar så snurrar bilen ett halvt varv. Broms i stillastående backar.', hold: 0.35, ok: (p) => p.slide > 0.35 && p.brake > 0 },
      { title: 'Nitro', text: by(`Håll ${K('Shift')}`, () => (api.stick() ? `Håll ${B('NITRO')}` : `Håll ${B('GAS')} och ${B('BROMS')} samtidigt`), `Håll ${K('A')}`), sub: 'Den blå mätaren. Med nitro rammar du hårdare.', go: (p) => { p.nitro = 1; }, hold: 0.5, ok: (p) => p.nitroOn },
      { title: 'Boxa', text: by(`Tryck ${K('E')} eller vänsterklicka`, `Tryck ${B('BOXA')}`, `Tryck ${K('X')}`), sub: 'Handsken siktar själv på närmaste bil.', ok: (p) => p.punchT < 0.2 },
      { title: 'Skjut missil', text: by(`Tryck ${K('R')} eller högerklicka`, `Tryck ${B('MISSIL')}`, `Tryck ${K('RB')}`), sub: 'Målsökande. Fler finns i luften.', go: () => { this.shots = api.shots(); }, ok: () => api.shots() > this.shots },
      { title: 'Flyg', text: by(`Kör minst 70 km/h och tryck ${K('Q')}`, `Kör minst 70 km/h och tryck ${B('FLYG')}`, `Kör minst 70 km/h och tryck ${K('Y')}`), max: 26, go: (p) => { p.fuel = 1; }, ok: (p) => p.fly },
      { title: 'Styr höjden', text: by(`${K('↑')} stiger, ${K('↓')} sjunker, ${K('Q')} fäller in vingarna`, () => (tilt() ? 'Luta telefonen bakåt för att stiga, framåt för att sjunka' : api.stick() ? 'Joysticken uppåt stiger, nedåt sjunker' : 'Dra tummen uppåt för att stiga, nedåt för att sjunka'), `Vänster spak bakåt stiger, ${K('Y')} fäller in vingarna`), sub: 'Den lila mätaren är flygbränsle.', max: 9, hold: 1.2, ok: (p) => p.fly && Math.abs(p.fp) > 0.12, skip: (p) => !p.fly },
      { title: 'Ta ett uppdrag', text: by('Kör in i en färgad ljuspelare', 'Kör in i en färgad ljuspelare', 'Kör in i en färgad ljuspelare'), sub: `${B('!')} på kartan är uppdrag, ${B('V')} är verkstad.`, max: 14, ok: () => api.mission() },
    ]; }
  get active() { return this.i >= 0; }
  start() { this.queue.length = 0; this.i = 0; this.enter(); }
  stop() { this.i = -1; this.tipT = 0; this.queue.length = 0; this.show(''); }
  enter() { this.t = 0; this.acc = 0; this.done = 0; const s = this.steps[this.i]; if (s.go) s.go(this.a.pl); }
  next() { this.i++; if (this.i >= this.steps.length) { this.i = -1; this.show(''); this.a.finished(); } else this.enter(); }
  word(t) { const d = this.a.device(), v = t[d]; return typeof v === 'function' ? v() : v; }
  // one-off tips: shown once per save
  tip(id, title, text, sub = '') { const seen = this.a.tips(); if (seen.includes(id) || this.active || this.queue.some((q) => q.id === id)) return; this.queue.push({ id, title, text, sub }); }
  show(h) { if (h !== this.html) { this.html = h; this.el.innerHTML = h; this.el.classList.toggle('on', !!h); } }
  update(dt) {
    if (!this.active) {
      if (this.tipT > 0) { if ((this.tipT -= dt) <= 0) this.show(''); return; } const q = this.queue.shift(); if (!q) return; this.a.tips().push(q.id); this.a.store(); this.tipT = 7; this.show(`<b>${q.title}</b><p>${typeof q.text === 'string' ? q.text : this.word(q.text)}</p>${q.sub ? `<small>${q.sub}</small>` : ''}`); return;
    }
    const s = this.steps[this.i], p = this.a.pl; this.t += dt; if (this.done > 0) { if ((this.done -= dt) <= 0) this.next(); return; }
    if (s.skip && this.t > 0.5 && s.skip(p)) { this.next(); return; } this.acc = s.ok(p) ? this.acc + dt : Math.max(0, this.acc - dt * 0.5);
    const head = `<i>${this.i + 1}/${this.steps.length}</i><b>${s.title}</b><p>${this.word(s.text)}</p>`;
    if (this.acc > (s.hold || 0)) { this.done = 0.9; this.a.sound(); this.show(`<i>${this.i + 1}/${this.steps.length}</i><b class="ok">✓ ${s.title}</b>`); return; }
    if (this.t > (s.max || 18)) { this.next(); return; } this.show(head + (s.sub ? `<small>${s.sub}</small>` : ''));
  }
}
// The full list for the help screen.
export const CONTROLS = {
  key: [['Gasa', K('W') + ' ' + K('↑')], ['Bromsa, backa', K('S') + ' ' + K('↓')], ['Svänga', K('A') + ' ' + K('D') + ' ' + K('←') + ' ' + K('→')], ['Handbroms', K('Mellanslag')], ['Nitro', K('Shift')], ['Boxa', K('E') + ' eller vänsterklick'], ['Missil', K('R') + ' eller högerklick'], ['Flyg av och på', K('Q')], ['Stig, sjunk i luften', K('↑') + ' ' + K('↓')], ['Mikrofon av och på', K('V')], ['Hör andra av och på', K('B')], ['Karta', K('M')], ['Byt kamera', K('C')], ['Fullskärm', K('F')], ['Paus', K('Esc')], ['Visa eller dölj tangenterna', K('H')]],
  stick: [['Gasa', 'Höger tumme på ' + B('GAS')], ['Bromsa, backa', B('BROMS')], ['Nitro', B('NITRO') + ', gasar också'], ['Svänga', 'Joysticken, vänster tumme'], ['Boxa', B('BOXA')], ['Missil', B('MISSIL')], ['Flyg av och på', B('FLYG') + ', kräver 70 km/h'], ['Stig, sjunk i luften', 'Joysticken uppåt, nedåt'], ['Byt till gyro', 'Paus, Styrning'], ['Prata med andra', 'Mikrofonen till vänster'], ['Tysta andra', 'Högtalaren till vänster'], ['Karta', B('KART')], ['Byt kamera', B('CAM')]],
  touch: [['Gasa', 'Höger tumme, hela högra halvan'], ['Bromsa, backa', 'Vänster tumme, hela vänstra halvan'], ['Nitro', 'Båda tummarna samtidigt'], ['Svänga', 'Vrid telefonen som en ratt'], ['Byt till joystick', 'Paus, Styrning'], ['Boxa', B('BOXA')], ['Missil', B('MISSIL')], ['Flyg av och på', B('FLYG') + ', kräver 70 km/h'], ['Stig, sjunk i luften', 'Luta telefonen bakåt, framåt'], ['Prata med andra', 'Mikrofonen under kartan'], ['Tysta andra', 'Högtalaren under kartan'], ['Karta', B('KART')], ['Byt kamera', B('CAM')], ['Paus', B('II')]],
  pad: [['Gasa', K('RT')], ['Bromsa, backa', K('LT')], ['Svänga', 'Vänster spak'], ['Handbroms', K('B')], ['Nitro', K('A')], ['Boxa', K('X')], ['Missil', K('RB')], ['Flyg av och på', K('Y')], ['Stig, sjunk i luften', 'Vänster spak bakåt, framåt'], ['Mikrofon, hör andra', 'Styrkors upp, ned'], ['Karta', K('Back')], ['Paus', K('Start')]],
};
export { by };
