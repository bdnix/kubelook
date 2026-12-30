package app

// Test-only exports.
var (
	MainWithContext = mainWithContext
	SignalContext   = signalContext
	LocalCommand    = local
	BrowserOpener   = browserOpener
	CheckLoopback   = checkLoopback
)

// Complete fills in what was not given on the command line.
func (o *LocalOptions) Complete(getenv func(string) string) error { return o.complete(getenv) }
