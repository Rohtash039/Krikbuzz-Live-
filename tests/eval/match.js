// A fixed match for evaluating Ask: a full first innings and eleven overs of the second.
import { nextBall } from '../../server/src/sim/simulator.js';
import { applyBall } from '../../shared/scorecard.js';

export function evalMatch() {
  const balls = [];
  let state = null;
  while (!(state?.innings[1]?.legalBalls >= 66) && !state?.complete) {
    const ball = nextBall(state, { run: 1 }, Buffer.alloc(32, 11));
    balls.push(ball);
    state = applyBall(state, ball);
  }
  return { state, balls };
}
