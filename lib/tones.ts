export const orderTone = { paid: "good", pending: "wait", expired: "" } as const;
export type OrderState = keyof typeof orderTone;
