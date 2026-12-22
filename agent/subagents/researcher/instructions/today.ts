import { defineDynamic, defineInstructions } from "eve/instructions";

/**
 * Today's date, so the model searches for what's current instead of trusting
 * what it was trained on. Set once per session: Claude's saved thinking stops
 * being valid if the instructions change partway through.
 */
export default defineDynamic(async (ctx) => {
  const today = await ctx.memo(`today:${ctx.session.id}`, () => new Date().toISOString().slice(0, 10));
  return defineInstructions({
    content: `Today's date is ${today}. Your training data ends well before it, so check anything that may have changed since (who holds a role, where a company is, how big it is, recent news) by searching, even when you feel sure.`,
  });
});
