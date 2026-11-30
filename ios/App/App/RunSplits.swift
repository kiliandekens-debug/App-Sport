import Foundation
import HealthKit

/// Intervals of a run recorded by the watch (Apple Health): one per step of a workout sent
/// from Kadence (warm-up, each rep and recovery, cool-down), or the whole run.
enum RunSplits {
    private static let store = HKHealthStore()

    static func intervals(start: Date, end: Date) async -> [[String: Double]] {
        guard HKHealthStore.isHealthDataAvailable(),
              let distance = HKQuantityType.quantityType(forIdentifier: .distanceWalkingRunning) else { return [] }
        try? await store.requestAuthorization(toShare: [], read: [HKObjectType.workoutType(), distance])

        let range = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
        let workouts: [HKWorkout] = await withCheckedContinuation { c in
            let q = HKSampleQuery(sampleType: .workoutType(), predicate: range, limit: 10,
                                  sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]) { _, samples, _ in
                c.resume(returning: (samples as? [HKWorkout]) ?? [])
            }
            store.execute(q)
        }
        guard let w = workouts.first(where: { $0.workoutActivityType == .running }) else { return [] }

        var parts: [(Date, Date)] = []
        if w.workoutActivities.count > 1 {
            parts = w.workoutActivities.map { ($0.startDate, $0.endDate ?? w.endDate) }
        } else if let segments = w.workoutEvents?.filter({ $0.type == .segment }), segments.count > 1 {
            parts = segments.map { ($0.dateInterval.start, $0.dateInterval.end) }
        } else {
            parts = [(w.startDate, w.endDate)]
        }

        var out: [[String: Double]] = []
        for (a, b) in parts where b > a {
            let p = NSCompoundPredicate(andPredicateWithSubpredicates: [
                HKQuery.predicateForObjects(from: w),
                HKQuery.predicateForSamples(withStart: a, end: b, options: .strictStartDate),
            ])
            let meters: Double = await withCheckedContinuation { c in
                let q = HKStatisticsQuery(quantityType: distance, quantitySamplePredicate: p, options: .cumulativeSum) { _, st, _ in
                    c.resume(returning: st?.sumQuantity()?.doubleValue(for: .meter()) ?? 0)
                }
                store.execute(q)
            }
            out.append(["secs": b.timeIntervalSince(a), "meters": meters])
        }
        return out
    }
}

/// Heart and fitness figures saved in Apple Health by the Apple Watch (see src/native.js
/// cardioHealth): one value per day (average of the day), over the last `days` days.
/// VO2 max (ml/kg/min), resting heart rate, heart rate variability (SDNN, ms), walking heart
/// rate average and heart rate recovery after one minute (bpm), hours of sleep per night.
/// Read only, nothing is saved.
enum CardioHealth {
    private static let store = HKHealthStore()

    private static var kinds: [(String, HKQuantityTypeIdentifier, HKUnit)] {
        let bpm = HKUnit.count().unitDivided(by: .minute())
        var list: [(String, HKQuantityTypeIdentifier, HKUnit)] = [
            ("vo2max", .vo2Max, HKUnit.literUnit(with: .milli).unitDivided(by: HKUnit.gramUnit(with: .kilo).unitMultiplied(by: .minute()))),
            ("resting", .restingHeartRate, bpm),
            ("hrv", .heartRateVariabilitySDNN, .secondUnit(with: .milli)),
            ("walking", .walkingHeartRateAverage, bpm),
        ]
        if #available(iOS 16.0, *) { list.append(("recovery", .heartRateRecoveryOneMinute, bpm)) }
        return list
    }

    static func read(days: Int) async -> [String: Any] {
        guard HKHealthStore.isHealthDataAvailable() else { return ["available": false] }
        var types: [HKObjectType] = kinds.compactMap { HKQuantityType.quantityType(forIdentifier: $0.1) }
        if let sleepType = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) { types.append(sleepType) }
        try? await store.requestAuthorization(toShare: [], read: Set(types))

        let cal = Calendar.current
        let end = Date()
        let start = cal.startOfDay(for: cal.date(byAdding: .day, value: -days, to: end) ?? end)
        var out: [String: Any] = ["available": true]
        for (key, id, unit) in kinds {
            guard let type = HKQuantityType.quantityType(forIdentifier: id) else { continue }
            let points: [[String: Double]] = await withCheckedContinuation { c in
                let q = HKStatisticsCollectionQuery(
                    quantityType: type,
                    quantitySamplePredicate: HKQuery.predicateForSamples(withStart: start, end: end, options: []),
                    options: .discreteAverage,
                    anchorDate: start,
                    intervalComponents: DateComponents(day: 1))
                q.initialResultsHandler = { _, results, _ in
                    var list: [[String: Double]] = []
                    results?.enumerateStatistics(from: start, to: end) { st, _ in
                        if let v = st.averageQuantity()?.doubleValue(for: unit) {
                            list.append(["t": st.startDate.timeIntervalSince1970 * 1000, "v": v])
                        }
                    }
                    c.resume(returning: list)
                }
                store.execute(q)
            }
            out[key] = points
        }
        out["sleep"] = await sleep(from: start, to: end)
        return out
    }

    /// Hours asleep per day (every sleep stage, not in bed or awake), counted on the day the
    /// sleep ends: a night from 23:30 to 7:00 belongs to the morning. Overlapping samples (iPhone
    /// and watch both recording) are merged so that they count once.
    private static func sleep(from start: Date, to end: Date) async -> [[String: Double]] {
        guard let type = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) else { return [] }
        let samples: [HKCategorySample] = await withCheckedContinuation { c in
            let q = HKSampleQuery(sampleType: type, predicate: HKQuery.predicateForSamples(withStart: start, end: end, options: []),
                                  limit: HKObjectQueryNoLimit,
                                  sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]) { _, found, _ in
                c.resume(returning: (found as? [HKCategorySample]) ?? [])
            }
            store.execute(q)
        }
        // HKCategoryValueSleepAnalysis: 1 asleep (unspecified), 3 core, 4 deep, 5 REM (0 in bed, 2 awake).
        let asleep: Set<Int> = [1, 3, 4, 5]
        var merged: [(Date, Date)] = []
        for s in samples where asleep.contains(s.value) {
            if let last = merged.last, s.startDate <= last.1 {
                merged[merged.count - 1].1 = max(last.1, s.endDate)
            } else {
                merged.append((s.startDate, s.endDate))
            }
        }
        let cal = Calendar.current
        var perDay: [Date: Double] = [:]
        for (a, b) in merged where b > a {
            perDay[cal.startOfDay(for: b), default: 0] += b.timeIntervalSince(a) / 3600
        }
        return perDay.keys.sorted().map { ["t": $0.timeIntervalSince1970 * 1000, "v": perDay[$0] ?? 0] }
    }
}
