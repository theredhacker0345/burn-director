/**
 * burn-director — polished demo program shown as the console's initial state.
 * Uses only registered STREAM DIRECTOR components. Actions are demonstrated in
 * prompt-options examples, not here.
 */
export const demoProgram = `root = SceneSet([preShow, onAir, break])
preShow = Scene("Pre-Show", [startIn, preNote, nextUp])
startIn = Countdown("Show starts in", "2025-03-14T18:00:00Z")
preNote = Note("Starting soon - be kind in chat, no spoilers.")
nextUp = LowerThird("Grand Finals - Best of 5", "Proper Esports League")
onAir = Scene("On Air", atchPoll, scoreboard, stats, viewersChart, milestone, caster, hypeAlert])
matchPoll = Poll("Who takes the series?", ["Crimson Wolves", "Neon Dynasty", "Game 3 decider"], 120)
scoreboard = Scoreboard("Crimson Wolves", 1, "Neon Dynasty", 2, "Best of 5")
stats = KpiRow([viewersKpi, followersKpi, subsKpi, goalKpi])
viewersKpi = Kpi("Live viewers", "24,318", "up")
followersKpi = Kpi("Channel followers", "98,470", "up")
subsKpi = Kpi("New subs today", "142")
goalKpi = Kpi("Follower goal", @Pct(98470, 100000))
viewersChart = Chart("Viewers last 5 rounds", ["R1", "R2", "R3", "R4", "R5"], [peakSeries, avgSeries])
peakSeries = Series("Peak", [18200, 21050, 22800, 24318, 23700])
avgSeries = Series("Average", [15400, 17200, 18900, 20500, 21100])
milestone = Note("Follower goal: 100K - only 1,530 to go!")
caster = LowerThird("Ari Nakamura", "Play-by-play caster")
hypeAlert = Alert("donation", "Mega donation from ChaosByte - thank you!", 12)
break = Scene("Break", [brb, backIn, breakAlert, roundNote])
brb = Note("BRB - tech break. Drop a follow while you wait!")
backIn = Countdown("Back in")
breakAlert = Alert("follow", "shoutout to everyone who followed during the Break", 15)
roundNote = Note("Scores update live - ask the director to bump the scoreboard.")`;
