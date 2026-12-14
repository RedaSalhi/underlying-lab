"""Underlying Lab backend."""
try:  # Use the OS trust store (macOS keychain, corporate proxies) for every TLS call.
    import truststore

    truststore.inject_into_ssl()
except ImportError:  # pragma: no cover - falls back to certifi
    pass
