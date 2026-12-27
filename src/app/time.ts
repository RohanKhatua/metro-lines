/** "about" is part of every time: they are estimates, not a timetable. */
export const aboutMinutes = (seconds: number) => `about ${Math.max(1, Math.round(seconds / 60))} min`;

export const count = (n: number, one: string, many = `${one}s`) => `${n === 0 ? 'no' : n} ${n === 1 ? one : many}`;
