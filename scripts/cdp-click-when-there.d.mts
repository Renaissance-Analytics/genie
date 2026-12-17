export function clickWhenThere(
    evaluate: (expression: string) => Promise<unknown>,
    clickExpression: string,
    ms?: number,
    step?: number,
): Promise<boolean>;
