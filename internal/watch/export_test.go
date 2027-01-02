package watch

// Select cuts an object down to the fields.
func Select(f Fields, o map[string]any) map[string]any { return f.selection().object(o) }
