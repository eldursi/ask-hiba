// Call in the `default` arm of a switch over a tagged union, so a new member is a compile error
// in every switch that does not handle it.
export const assertNever = (x: never): never => {
  throw new Error(`Unhandled discriminated-union member: ${JSON.stringify(x)}`);
};
