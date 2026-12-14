import 'dart:async';

import '../../lifecycle/offboarding/offboarding_models.dart';
import '../../lifecycle/offboarding/offboarding_store.dart';
import '../data/auth_api_service.dart';
import '../data/auth_models.dart';

enum AuthStep { email, code, success }

enum AuthStatus { idle, loading }

class AuthState {
  const AuthState({
    required this.step,
    required this.status,
    required this.email,
    required this.otp,
    this.session,
    this.error,
    this.closedAccount,
    this.codeSent = const OtpSent(),
  });

  factory AuthState.initial() {
    return const AuthState(
      step: AuthStep.email,
      status: AuthStatus.idle,
      email: '',
      otp: '',
    );
  }

  final AuthStep step;
  final AuthStatus status;
  final String email;
  final String otp;
  final AuthSession? session;
  final String? error;

  /// The email's account has ended, where the lifecycle is on: the
  /// account-closed screen (R6) takes over from the form.
  final AccountClosedInfo? closedAccount;

  /// Where the code they are about to type went (the mail unless the server
  /// said WhatsApp).
  final OtpSent codeSent;

  /// What they typed can sign someone in: an email, or an Indian mobile
  /// number in any of its usual shapes (98123 45678, +91-98123-45678,
  /// 09812345678). The field is named `email` from when it took only that.
  bool get isSignInInfoValid => isEmail || isMobileNumber;

  bool get isEmail => RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email);

  bool get isMobileNumber {
    if (email.contains('@') || RegExp(r'[^\d\s+()-]').hasMatch(email)) {
      return false;
    }
    var digits = email.replaceAll(RegExp(r'\D'), '');
    if (digits.length == 11 && digits.startsWith('0')) {
      digits = digits.substring(1);
    }
    if (digits.length == 12 && digits.startsWith('91')) {
      digits = digits.substring(2);
    }
    return RegExp(r'^[6-9]\d{9}$').hasMatch(digits);
  }

  bool get isOtpComplete => RegExp(r'^\d{6}$').hasMatch(otp);

  bool get isLoading => status == AuthStatus.loading;

  AuthState copyWith({
    AuthStep? step,
    AuthStatus? status,
    String? email,
    String? otp,
    AuthSession? session,
    String? error,
    bool clearError = false,
    AccountClosedInfo? closedAccount,
    OtpSent? codeSent,
  }) {
    return AuthState(
      step: step ?? this.step,
      status: status ?? this.status,
      email: email ?? this.email,
      otp: otp ?? this.otp,
      session: session ?? this.session,
      error: clearError ? null : error ?? this.error,
      // Shown once: any later event clears it.
      closedAccount: closedAccount,
      codeSent: codeSent ?? this.codeSent,
    );
  }
}

sealed class AuthEvent {
  const AuthEvent();
}

class AuthEmailChanged extends AuthEvent {
  const AuthEmailChanged(this.email);
  final String email;
}

class AuthOtpChanged extends AuthEvent {
  const AuthOtpChanged(this.otp);
  final String otp;
}

class RequestAuthOtp extends AuthEvent {
  const RequestAuthOtp();
}

class VerifyAuthOtp extends AuthEvent {
  const VerifyAuthOtp();
}

class EditAuthEmail extends AuthEvent {
  const EditAuthEmail();
}

class ClearAuthError extends AuthEvent {
  const ClearAuthError();
}

/// The session changed under us — first-run added a photo and interests — and
/// the welcome screen behind it should show the new one.
class SessionUpdated extends AuthEvent {
  const SessionUpdated(this.session);

  final AuthSession session;
}

class AuthBloc {
  AuthBloc({AuthApiService? service})
    : _service = service ?? AuthApiService(),
      _state = AuthState.initial();

  final AuthApiService _service;
  final _controller = StreamController<AuthState>.broadcast();
  AuthState _state;

  AuthState get state => _state;

  Stream<AuthState> get stream => _controller.stream;

  void add(AuthEvent event) {
    _handle(event);
  }

  void dispose() {
    _controller.close();
  }

  void _emit(AuthState state) {
    _state = state;
    if (!_controller.isClosed) {
      _controller.add(state);
    }
  }

  Future<void> _handle(AuthEvent event) async {
    switch (event) {
      case SessionUpdated(:final session):
        _emit(_state.copyWith(session: session));
      case AuthEmailChanged(:final email):
        _emit(_state.copyWith(email: email.trim(), clearError: true));
      case AuthOtpChanged(:final otp):
        _emit(_state.copyWith(otp: otp, clearError: true));
      case RequestAuthOtp():
        if (!_state.isSignInInfoValid || _state.isLoading) return;
        _emit(_state.copyWith(status: AuthStatus.loading, clearError: true));
        try {
          final sent = await _service.requestOtp(_state.email);
          _emit(
            _state.copyWith(
              step: AuthStep.code,
              status: AuthStatus.idle,
              otp: '',
              codeSent: sent,
            ),
          );
        } catch (error) {
          final closed = error is AuthApiException
              ? await accountClosedFor(
                  statusCode: error.statusCode,
                  message: error.message,
                  body: error.body,
                  email: _state.email,
                )
              : null;
          _emit(
            _state.copyWith(
              status: AuthStatus.idle,
              error: error.toString(),
              closedAccount: closed,
            ),
          );
        }
      case VerifyAuthOtp():
        if (!_state.isOtpComplete || _state.isLoading) return;
        _emit(_state.copyWith(status: AuthStatus.loading, clearError: true));
        try {
          final session = await _service.verifyOtp(_state.email, _state.otp);
          _emit(
            _state.copyWith(
              step: AuthStep.success,
              status: AuthStatus.idle,
              session: session,
            ),
          );
        } catch (error) {
          _emit(
            _state.copyWith(status: AuthStatus.idle, error: error.toString()),
          );
        }
      case EditAuthEmail():
        _emit(
          _state.copyWith(
            step: AuthStep.email,
            status: AuthStatus.idle,
            otp: '',
            clearError: true,
          ),
        );
      case ClearAuthError():
        _emit(_state.copyWith(clearError: true));
    }
  }
}
