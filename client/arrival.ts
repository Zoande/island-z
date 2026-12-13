/** A pair of broken sea stacks, mirrored in the marks on the compass. */
export const coveEmblem=`<svg class="cove-emblem" viewBox="0 0 72 64" aria-hidden="true">
  <circle cx="36" cy="31" r="27" stroke="currentColor" stroke-width="1.4" fill="none" stroke-dasharray="51 6"/>
  <circle cx="45" cy="24" r="7" fill="var(--amber)"/>
  <path d="M3 42 17 38 29 11l4 4 5 19 5-6 7 4 4 5 15 5H3Zm9 4 22 1 24-1-11 3H28Zm12 6 19 .8-8 2Z" fill="currentColor"/>
  <path d="m22 34 7-19-1 13 3 6-4-1-1 5Z" fill="#16383c"/>
</svg>`;

// Original outline lettering. Use a single scalable mark during connection,
// first join and recovery so the game is recognisable before fonts arrive.
const wordmark=`<svg class="wordmark" viewBox="0 0 493 103" aria-label="Island Z" role="img">
  <g fill="currentColor" fill-rule="evenodd">
    <path d="M2 3h22v96H2z"/>
    <path d="M33 63h21v14l4 4h7l4-4V65L38 44l-5-8V14L44 3h35l11 11v22H69V24l-4-4h-7l-4 4v9l31 21 5 8v26L79 99H44L33 88z"/>
    <path d="M99 3h22v77h25v19H99z"/>
    <path d="M150 99 168 3h31l17 96h-22l-2-16h-18l-3 16zm26-34h13l-6-44z"/>
    <path d="M224 99V3h22l18 51-1-51h20v96h-21l-19-51 1 51z"/>
    <path d="M294 3h44l15 15v66l-15 15h-44zm22 18v59h10l5-5V26l-5-5z"/>
  </g>
  <g fill="var(--amber)">
    <path d="m381 3 107-1-16 20-30 3-10-2-58 2zM489 2l-59 70-18 2-23 23-19 2 17-28 15-12 30-42z"/>
    <path d="m398 80 85-4-17 22-97 1z"/>
  </g>
</svg>`;

export const arrival=`<div class="overlay" id="overlay">
  <div class="arrival-copy">
    <div class="arrival-kicker">${coveEmblem}<span>Multiplayer survival</span></div>
    ${wordmark}
    <form id="join" hidden>
      <label for="nickname">Survivor name</label>
      <input id="nickname" name="nickname" type="text" required maxlength="24" autocomplete="nickname" spellcheck="false"
        aria-describedby="nickname-info" placeholder="Enter your name"/>
      <small id="nickname-info">Other players will see this name. Your progress is linked to this browser.</small>
      <button type="submit" disabled>Join island <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M2 12h19m-8-8 8 8-8 8"/></svg></button>
    </form>
    <div class="arrival-status" role="status">
      <h1 id="overlay-title">Finding the island</h1>
      <p id="message">Connecting to the world server…</p>
      <div class="loading-line" id="loading-line"></div>
      <button id="retry" hidden>Try again</button>
    </div>
  </div>
  <footer class="arrival-help"><b>First steps</b><span>Right-click a tree or rock to gather materials. Press E to craft your first tool.</span></footer>
</div>`;
