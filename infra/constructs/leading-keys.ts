// The DynamoDB condition that limits an IAM statement to items whose partition key is in `keys`.
// ForAllValues is true for a request with no LeadingKeys at all, so the Null condition keeps the
// grant closed for a key-less action (Scan, PartiQL).
export const leadingKeysCondition = (
  keys: readonly string[],
  operator: 'StringEquals' | 'StringLike' = 'StringEquals',
): Record<string, Record<string, string | readonly string[]>> => {
  return {
    [`ForAllValues:${operator}`]: { 'dynamodb:LeadingKeys': keys },
    Null: { 'dynamodb:LeadingKeys': 'false' },
  };
};
