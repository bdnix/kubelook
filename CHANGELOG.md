# Changelog

## [0.1.0-rc.6](https://github.com/bdnix/kubelook/compare/v0.1.0-rc.5...v0.1.0-rc.6) (2027-01-02)


### Features

* closing a shell ends it in the container too ([#103](https://github.com/bdnix/kubelook/issues/103)) ([a3bfb8e](https://github.com/bdnix/kubelook/commit/a3bfb8e8e21a54fe39f3e7fd755495138bafc12f))
* live lists send only what they show ([#105](https://github.com/bdnix/kubelook/issues/105)) ([8ea8e5d](https://github.com/bdnix/kubelook/commit/8ea8e5d07b69cc8ea9886beddbce9039345a72b2))
* sessions end when nobody uses them, and Vault is asked only for what users do ([#102](https://github.com/bdnix/kubelook/issues/102)) ([59bd250](https://github.com/bdnix/kubelook/commit/59bd250002ed68d9522fc2e42c2f5fe83f3f25a6))

## [0.1.0-rc.5](https://github.com/bdnix/kubelook/compare/v0.1.0-rc.4...v0.1.0-rc.5) (2027-01-01)


### Features

* **local:** one command installs the latest version, or updates it ([#101](https://github.com/bdnix/kubelook/issues/101)) ([ff7730a](https://github.com/bdnix/kubelook/commit/ff7730ace8697dc2a563de422d93b50abc99700c))


### Bug Fixes

* **ci:** releases publish their binaries, image and chart again ([#99](https://github.com/bdnix/kubelook/issues/99)) ([676b52f](https://github.com/bdnix/kubelook/commit/676b52f23d667832dce7743086f879505b415e78))

## [0.1.0-rc.4](https://github.com/bdnix/kubelook/compare/v0.1.0-rc.3...v0.1.0-rc.4) (2027-01-01)


### Bug Fixes

* **deps:** ship the patched DOMPurify in the editor ([#96](https://github.com/bdnix/kubelook/issues/96)) ([2c91cc9](https://github.com/bdnix/kubelook/commit/2c91cc9979cc66df1aa6d4c5600a10953ce6abe4))
* **web:** the YAML editor uses the cluster's schema again ([#97](https://github.com/bdnix/kubelook/issues/97)) ([970584a](https://github.com/bdnix/kubelook/commit/970584a56b1a2c259f6074cfcf7c31422b8065b6))

## [0.1.0-rc.3](https://github.com/bdnix/kubelook/compare/v0.1.0-rc.2...v0.1.0-rc.3) (2026-12-31)


### ⚠ BREAKING CHANGES

* **chart:** database.driver, database.sqlitePath and database.rolesSecret are removed; with a database server, set persistence.enabled: false.
* database.driver and database.sqlitePath are removed from the configuration. database.migrateOnStart now defaults to true for every database. kubelook migrate and kubelook audit-cleanup use KUBELOOK_MIGRATE_DATABASE_URL and KUBELOOK_AUDIT_CLEANUP_DATABASE_URL when they are set and the server's URL otherwise, for any database.

### Features

* add resource lists, sign-in and credentials, YAML editing, and secrets features ([57a7fdd](https://github.com/bdnix/kubelook/commit/57a7fdd2a1a95429279ea6ef0fd1b83a389bdec5))
* **chart:** the chart describes a database URL and a volume, not database products ([a3b16d5](https://github.com/bdnix/kubelook/commit/a3b16d525953feeb9b3a589374908ed899115998))
* one database URL for every database ([f0028e6](https://github.com/bdnix/kubelook/commit/f0028e636564b0e8a3b21a9ea759aa1c01ac786e))
* **stage 10:** README with screenshots and badges, Istio on the resource map ([62c3370](https://github.com/bdnix/kubelook/commit/62c3370b66a0aa64e0a98f38dadb53ce45bc2373))
* **stage 11:** the palette opens every page; third-party tools without features of our own ([#87](https://github.com/bdnix/kubelook/issues/87)) ([c19fdd1](https://github.com/bdnix/kubelook/commit/c19fdd17d8fec510caa9817c7640664b91c8782f))
* **stage 12:** users bring their own Vaults, several at once ([#88](https://github.com/bdnix/kubelook/issues/88)) ([871db56](https://github.com/bdnix/kubelook/commit/871db565ee5e69f4cbf8b7c92b5df62227e948ec))
* **stage 13:** kubelook local, one command to run it on your own computer ([#89](https://github.com/bdnix/kubelook/issues/89)) ([a509949](https://github.com/bdnix/kubelook/commit/a509949ec8879c32cef93bd4f9dcf0a490372408))
* **stage 2:** the design in code: slate theme on Mantine, screenshot tests, every shared component ([#81](https://github.com/bdnix/kubelook/issues/81)) ([35f1bb7](https://github.com/bdnix/kubelook/commit/35f1bb75512a5ae998530991f455775bdd8ef964))
* **stage 3:** the whole interface ([#84](https://github.com/bdnix/kubelook/issues/84)) ([48f1f67](https://github.com/bdnix/kubelook/commit/48f1f67d4208adbba0f9770c5154561658046ac6))
* **stage 9:** prove the platform features on real systems ([#86](https://github.com/bdnix/kubelook/issues/86)) ([e4ceec9](https://github.com/bdnix/kubelook/commit/e4ceec904ee244f84914a7ab99b73dd629c8151d))
* **U0.2:** a local demo of the whole stack with devbox ([9d0f3f2](https://github.com/bdnix/kubelook/commit/9d0f3f20a983f09464784ea598b8b1acbd53b8b4))
* **U1.1:** re-sealed kubeconfig copies reach the browser ([11ee322](https://github.com/bdnix/kubelook/commit/11ee322761f676cf4ea2e2710a1764fc0713986c))
* **U1.3:** the resource map sends its graph frames as droppable ([f1ccd66](https://github.com/bdnix/kubelook/commit/f1ccd661162df2dedb250ceaa963991c2c6ec5af))
* **U1.6:** hack/ci-select-postgres.sh decides which changes run the PostgreSQL integration tests ([5d8ab8b](https://github.com/bdnix/kubelook/commit/5d8ab8ba8b9a5c10240c414a6527b0c960a3ff97))
* **U1.6:** the PostgreSQL and two-replica integration tests run only when the change can affect them ([828b9d2](https://github.com/bdnix/kubelook/commit/828b9d21e82865b5d7c5cd3f7fbcdc0219d10b9e))
* **U1.6:** the PostgreSQL pass also runs when a change can affect what the replicas share ([4af2f2c](https://github.com/bdnix/kubelook/commit/4af2f2c09b503542ab12891fbbf7f8b91dad0f5b))


### Bug Fixes

* **deps:** dompurify 3.5.1 through the monaco-editor override (GHSA-hrxw-jjj6-2g2j) ([d6dd24a](https://github.com/bdnix/kubelook/commit/d6dd24a2130cdb92a067e5920f3a9b0d680fd3c1))
* **deps:** Go 1.27.5 and golang.org/x/net v0.64.0 for GO-2026-7052 ([#70](https://github.com/bdnix/kubelook/issues/70)) ([93d9de4](https://github.com/bdnix/kubelook/commit/93d9de4b6b9bab10c8f47eb14f45f9829017d250))
* **hack:** scripts run on macOS bash 3 and BSD tools as well as on Linux ([2a56d70](https://github.com/bdnix/kubelook/commit/2a56d700cb7709c149d44cbfd14894b4edfee775))
* **jobs:** renew job leases on a goroutine of their own ([bc3680f](https://github.com/bdnix/kubelook/commit/bc3680f9ce9bdb93254f497c238fa26fc9579f82))
* **jobs:** renew job leases on a goroutine of their own in Runner.Run ([89a34b2](https://github.com/bdnix/kubelook/commit/89a34b2ed069f755d6f5110e00f3683111095400))
* open clusters with the picked role, keep job errors on PostgreSQL, and correct outdated docs ([#83](https://github.com/bdnix/kubelook/issues/83)) ([324631e](https://github.com/bdnix/kubelook/commit/324631e1689da315692a41f18d708663546b9313))
* **shell:** hold input until the shell is announced, so a container without bash falls back to sh ([#67](https://github.com/bdnix/kubelook/issues/67)) ([ffa2290](https://github.com/bdnix/kubelook/commit/ffa229063aa99c2405fcfce5a9681e01820c0cfe))
* **U1.3:** map graphs are latest frames; the droppable queue is gone ([aeba68a](https://github.com/bdnix/kubelook/commit/aeba68ac799bc885ff1bd16b8c69298b8e9593a9))
* **U1.4:** storagemigration.k8s.io and lifecycle.k8s.io are built-in groups, not custom resources ([564457e](https://github.com/bdnix/kubelook/commit/564457ed3e3094a84b084003a1e40a2db3098b24))
* **ws:** a channel whose factory returns after the connection closed is closed ([f8e3cf2](https://github.com/bdnix/kubelook/commit/f8e3cf2f128daaf614ccd272aec54028d3571b0a))
* **ws:** queue opened and the held frames before a channel stops opening ([4d9cdcc](https://github.com/bdnix/kubelook/commit/4d9cdcc427fec41fac14ef1f21939e48fa0d50ec))

## [0.1.0-rc.2](https://github.com/bdnix/kubelook/compare/v0.1.0-rc.1...v0.1.0-rc.2) (2026-11-25)


### Bug Fixes

* **execs:** closing a shell while its first attempt starts no longer hangs ([062c8f1](https://github.com/bdnix/kubelook/commit/062c8f1a8c53b4cfd208b274fba77276a1583647))
* **watch:** a 401 from the API server is retried with a fresh client instead of failing the watch for good ([9909ff1](https://github.com/bdnix/kubelook/commit/9909ff184e48bfd30ce385fe15d71fca7a087872))
