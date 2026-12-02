import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

private let brand = Color(red: 0.0, green: 0.64, blue: 1.0) // #00A3FF
private let gold = Color(red: 1.0, green: 0.78, blue: 0.19)
private let go = Color(red: 0.2, green: 0.78, blue: 0.35)

/// What the activity shows right now. The rest runs on its own (system timers); when it
/// ends, the activity goes stale and switches to « C'est reparti » without the app.
private struct Look {
    let st: SessionActivityAttributes.ContentState
    let stale: Bool

    var restRange: ClosedRange<Date>? {
        guard let a = st.restStart, let b = st.restEnd, b > a else { return nil }
        return a...b
    }
    var resting: Bool { restRange != nil && !stale && (st.restEnd ?? .distantPast) > Date() }
    var restOver: Bool { st.restEnd != nil && !resting }
    var record: Bool { !st.record.isEmpty }
    /// The fuse burns blue, or gold when the next set can beat the record.
    var tint: Color { restOver || (resting && st.ready) ? go : record ? gold : brand }
}

/// The fuse: a bar that burns down from right to left during the rest, with a spark at its end.
private struct Fuse: View {
    let range: ClosedRange<Date>
    let tint: Color

    var body: some View {
        ProgressView(timerInterval: range, countsDown: true) {
            EmptyView()
        } currentValueLabel: {
            EmptyView()
        }
        .progressViewStyle(.linear)
        .tint(tint)
        .labelsHidden()
    }
}

private struct RecordLine: View {
    let text: String
    var body: some View {
        Label {
            Text("\(text) = record")
                .font(.system(.footnote, design: .rounded).weight(.semibold))
        } icon: {
            Image(systemName: "trophy.fill")
        }
        .foregroundStyle(gold)
        .lineLimit(1)
    }
}

/// Heart rate from the Apple Watch, and « prêt » once it has come down during the rest.
private struct HeartLine: View {
    let look: Look

    var body: some View {
        if look.st.hr > 0 {
            HStack(spacing: 6) {
                Label("\(look.st.hr)", systemImage: "heart.fill")
                    .foregroundStyle(.red)
                    .monospacedDigit()
                if look.resting && look.st.ready {
                    Text("Prêt")
                        .padding(.horizontal, 7)
                        .padding(.vertical, 1)
                        .background(Capsule().fill(go))
                        .foregroundStyle(.black)
                }
            }
            .font(.system(.footnote, design: .rounded).weight(.semibold))
        }
    }
}

private struct Buttons: View {
    let look: Look

    var body: some View {
        HStack(spacing: 8) {
            if look.resting {
                Button(intent: AddRestIntent()) {
                    Text("+15 s").frame(maxWidth: .infinity)
                }
                .tint(.white.opacity(0.25))
                Button(intent: SkipRestIntent()) {
                    Label("Passer", systemImage: "forward.end.fill").frame(maxWidth: .infinity)
                }
                .tint(.white.opacity(0.25))
            } else if !look.st.validated && look.st.ex >= 0 && look.st.reps > 0 {
                Button(intent: ValidateSetIntent()) {
                    Label("Valider \(look.st.next)", systemImage: "checkmark").frame(maxWidth: .infinity)
                }
                .tint(look.record ? gold : brand)
            }
        }
        .font(.system(.footnote, design: .rounded).weight(.semibold))
        .buttonStyle(.borderedProminent)
    }
}

private struct Countdown: View {
    let range: ClosedRange<Date>
    var body: some View {
        Text(timerInterval: range, countsDown: true)
            .monospacedDigit()
            .multilineTextAlignment(.trailing)
    }
}

/// The ring of the lock screen: the rest burning down around the countdown, or the set
/// to do (« 3/4 ») with the session's progress around it.
private struct Ring: View {
    let look: Look

    /// « 3/4 » from « Série 3/4 », else the session's sets.
    private var rank: String {
        if let last = look.st.setLabel.split(separator: " ").last, last.contains("/") { return String(last) }
        return "\(look.st.done)/\(look.st.total)"
    }
    private var sessionShare: CGFloat {
        look.st.total > 0 ? CGFloat(look.st.done) / CGFloat(look.st.total) : 0
    }

    var body: some View {
        ZStack {
            if look.resting, let r = look.restRange {
                ProgressView(timerInterval: r, countsDown: true) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
                .progressViewStyle(.circular)
                .tint(look.tint)
                .labelsHidden()
                VStack(spacing: 0) {
                    Text(timerInterval: r, countsDown: true)
                        .font(.system(size: 26, weight: .heavy, design: .rounded))
                        .monospacedDigit()
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 70)
                    Text("repos")
                        .font(.system(size: 11, weight: .bold, design: .rounded))
                        .foregroundStyle(look.tint)
                }
            } else {
                Circle()
                    .stroke(Color.white.opacity(0.14), lineWidth: 7)
                Circle()
                    .trim(from: 0, to: max(0.02, sessionShare))
                    .stroke(look.tint, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                VStack(spacing: 0) {
                    Text(rank)
                        .font(.system(size: 26, weight: .heavy, design: .rounded))
                        .monospacedDigit()
                        .minimumScaleFactor(0.6)
                    Text(look.restOver ? "c'est parti" : look.st.ex >= 0 ? "série" : "séance")
                        .font(.system(size: 11, weight: .bold, design: .rounded))
                        .foregroundStyle(look.tint)
                }
                .padding(.horizontal, 10)
            }
        }
        .frame(width: 92, height: 92)
        .accessibilityElement(children: .combine)
    }
}

/// Lock screen banner (and Apple Watch Smart Stack): the ring on the left, the set on the
/// right, then the heart rate and the buttons on one line.
private struct LockScreen: View {
    let look: Look

    private var state: Text {
        if look.resting { return Text("Repos · ").foregroundColor(look.tint) + Text(look.st.setLabel) }
        if look.restOver { return Text("C'est reparti · ").foregroundColor(look.tint) + Text(look.st.setLabel) }
        return Text(look.st.setLabel)
    }

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            Ring(look: look)
            VStack(alignment: .leading, spacing: 3) {
                (state + Text(look.st.total > 0 ? " · séance \(look.st.done)/\(look.st.total)" : ""))
                    .font(.system(.caption, design: .rounded).weight(.bold))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Text(look.st.exercise)
                    .font(.system(.headline, design: .rounded).weight(.heavy))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                if look.record {
                    Label("\(look.st.record) = record", systemImage: "trophy.fill")
                        .font(.system(.subheadline, design: .rounded).weight(.heavy))
                        .foregroundStyle(gold)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                } else if !look.st.next.isEmpty {
                    if look.resting {
                        (Text("Ensuite ").foregroundColor(.secondary) + Text(look.st.next))
                            .font(.system(.subheadline, design: .rounded).weight(.bold))
                            .lineLimit(1)
                    } else {
                        Text(look.st.next)
                            .font(.system(.title3, design: .rounded).weight(.heavy))
                            .monospacedDigit()
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                }
                HStack(spacing: 8) {
                    HeartLine(look: look)
                    Spacer(minLength: 0)
                    RingButtons(look: look)
                }
                .padding(.top, 2)
            }
        }
        .padding(14)
    }
}

/// Compact buttons of the lock screen: « +15 s » and a round « Passer » during the rest,
/// « Valider » when a set is waiting.
private struct RingButtons: View {
    let look: Look

    var body: some View {
        if look.resting {
            HStack(spacing: 6) {
                Button(intent: AddRestIntent()) {
                    Text("+15 s")
                }
                .tint(.white.opacity(0.2))
                Button(intent: SkipRestIntent()) {
                    Label("Passer", systemImage: "forward.end.fill")
                        .labelStyle(.iconOnly)
                        .foregroundStyle(.black)
                }
                .tint(look.tint)
            }
            .font(.system(.footnote, design: .rounded).weight(.bold))
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
        } else if !look.st.validated && look.st.ex >= 0 && look.st.reps > 0 {
            Button(intent: ValidateSetIntent()) {
                Label("Valider", systemImage: "checkmark")
                    .foregroundStyle(.black)
            }
            .tint(look.tint)
            .font(.system(.subheadline, design: .rounded).weight(.heavy))
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
        }
    }
}

struct SessionLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: SessionActivityAttributes.self) { context in
            LockScreen(look: Look(st: context.state, stale: context.isStale))
                .activityBackgroundTint(Color.black.opacity(0.82))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let look = Look(st: context.state, stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(look.st.exercise)
                            .font(.system(.footnote, design: .rounded).weight(.semibold))
                            .lineLimit(1)
                        Text(look.resting ? "Ensuite : \(look.st.next)" : look.restOver ? "C'est reparti : \(look.st.next)" : "\(look.st.setLabel) · \(look.st.next)")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if look.resting, let r = look.restRange {
                        Countdown(range: r)
                            .font(.system(.title2, design: .rounded).weight(.semibold))
                            .foregroundStyle(look.tint)
                            .frame(maxWidth: 80, alignment: .trailing)
                    } else {
                        Text("\(look.st.done)/\(look.st.total)")
                            .font(.system(.title3, design: .rounded).weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(look.restOver ? go : .secondary)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        if look.resting, let r = look.restRange {
                            Fuse(range: r, tint: look.tint)
                        }
                        HeartLine(look: look)
                        if look.record {
                            RecordLine(text: look.st.record)
                        }
                        Buttons(look: look)
                    }
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                Image(systemName: look.record ? "trophy.fill" : look.resting ? "flame.fill" : look.restOver ? "bolt.fill" : "dumbbell.fill")
                    .foregroundStyle(look.tint)
            } compactTrailing: {
                if look.resting, let r = look.restRange {
                    Countdown(range: r)
                        .font(.system(.footnote, design: .rounded).weight(.semibold))
                        .foregroundStyle(look.tint)
                        .frame(maxWidth: 44)
                } else {
                    Text(look.st.next.replacingOccurrences(of: " kg", with: ""))
                        .font(.system(.caption2, design: .rounded).weight(.semibold))
                        .foregroundStyle(look.restOver ? go : look.record ? gold : .primary)
                        .lineLimit(1)
                        .frame(maxWidth: 64)
                }
            } minimal: {
                if look.resting, let r = look.restRange {
                    ProgressView(timerInterval: r, countsDown: true) {
                        EmptyView()
                    } currentValueLabel: {
                        Image(systemName: look.record ? "trophy.fill" : "flame.fill")
                            .font(.system(size: 9))
                    }
                    .progressViewStyle(.circular)
                    .tint(look.tint)
                } else {
                    Image(systemName: look.record ? "trophy.fill" : look.restOver ? "bolt.fill" : "dumbbell.fill")
                        .foregroundStyle(look.tint)
                }
            }
            .keylineTint(look.tint)
        }
    }
}
