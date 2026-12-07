// jsdom ships no types, and `@types/jsdom`, hoisted to the root of the workspace, changes the
// global types every other package compiles against: this declares the one constructor the
// tests of the site use.
declare module 'jsdom' {
  export class JSDOM {
    constructor(html?: string);
    readonly window: Window;
  }
}
