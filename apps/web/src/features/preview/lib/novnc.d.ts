// noVNC 1.7 ships no types, and the @types package in the tree describes the old lib/ build:
// the tab uses its own small interface (RfbClient in useComputerScreen)
declare module '@novnc/novnc' {
    const RFB: unknown
    export default RFB
}
