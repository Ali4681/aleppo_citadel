/**
 * The colours an operator may have: names of design tokens (frontend tokens.css --operator-<name>, light and dark).
 * Never red (damage) or violet (no service), and no green or amber (the coverage levels).
 */
export const OPERATOR_COLORS = ['blue', 'orange', 'teal', 'cyan', 'brown', 'slate', 'navy'] as const;
export type OperatorColor = (typeof OPERATOR_COLORS)[number];
