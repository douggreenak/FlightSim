import type { Aircraft, Challenge } from '../challenges';

/** Shows the current challenge, takes typed answers and reports progress. */
export function createChallengePanel(box: HTMLElement, onClose: () => void, onHow: () => void) {
  box.innerHTML = `<button class="close" aria-label="Leave challenge">✕</button><b></b><p class="brief"></p><p class="mapnote"></p><button type="button" class="how">How does a VOR work?</button>
    <form><label><span></span> <input size="6" autocomplete="off"></label> <button>Check</button></form><p class="result" role="status"></p>`;
  const q = <T extends HTMLElement>(s: string) => box.querySelector(s) as T;
  const form = q<HTMLFormElement>('form'), input = q<HTMLInputElement>('input'), result = q('.result');
  let current: Challenge | null = null, finished = false, asked = false, seconds = 0, latest: Aircraft;

  const elapsed = () => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  form.onsubmit = e => {
    e.preventDefault();
    if (!current?.answer || finished) return;
    const { correct, message } = current.answer.check(input.value, latest);
    finished = correct;
    result.textContent = correct ? `${message} Time ${elapsed()}.` : message;
    if (correct) asked = true;
    input.blur();
  };
  q('.close').onclick = onClose;
  q('.how').onclick = onHow;

  return {
    show(challenge: Challenge | null) {
      current = challenge;
      finished = asked = false;
      seconds = 0;
      box.hidden = !challenge;
      if (!challenge) return;
      q('b').textContent = challenge.title;
      q('.brief').textContent = challenge.brief;
      q('.mapnote').textContent = challenge.map === 'hidden' ? 'The map is off for this challenge; it comes back when you finish.' : 'The map may be used in this challenge.';
      form.hidden = !challenge.answer;
      q('form span').textContent = challenge.answer?.label ?? '';
      input.value = result.textContent = '';
    },
    /** Returns true on the frame the challenge is completed. */
    update(now: Aircraft, dt: number): boolean {
      latest = now;
      if (!current) return false;
      if (asked) {
        asked = false;
        return true;
      }
      if (finished) return false;
      seconds += dt;
      if (!current.fly) return false;
      const { done, message } = current.fly(now, dt);
      finished = done;
      result.textContent = done ? `${message} Time ${elapsed()}.` : message;
      return done;
    },
  };
}
