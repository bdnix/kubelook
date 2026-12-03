# Changelog

## [0.1.0-rc.3](https://github.com/bdnix/kubelook/compare/v0.1.0-rc.2...v0.1.0-rc.3) (2026-12-03)


### Features

* **U0.2:** a local demo of the whole stack with devbox ([9d0f3f2](https://github.com/bdnix/kubelook/commit/9d0f3f20a983f09464784ea598b8b1acbd53b8b4))


### Bug Fixes

* **jobs:** renew job leases on a goroutine of their own ([bc3680f](https://github.com/bdnix/kubelook/commit/bc3680f9ce9bdb93254f497c238fa26fc9579f82))
* **jobs:** renew job leases on a goroutine of their own in Runner.Run ([89a34b2](https://github.com/bdnix/kubelook/commit/89a34b2ed069f755d6f5110e00f3683111095400))

## [0.1.0-rc.2](https://github.com/bdnix/kubelook/compare/v0.1.0-rc.1...v0.1.0-rc.2) (2026-11-25)


### Bug Fixes

* **execs:** closing a shell while its first attempt starts no longer hangs ([062c8f1](https://github.com/bdnix/kubelook/commit/062c8f1a8c53b4cfd208b274fba77276a1583647))
* **watch:** a 401 from the API server is retried with a fresh client instead of failing the watch for good ([9909ff1](https://github.com/bdnix/kubelook/commit/9909ff184e48bfd30ce385fe15d71fca7a087872))
