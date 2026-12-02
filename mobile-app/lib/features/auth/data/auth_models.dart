class AuthUser {
  const AuthUser({
    required this.id,
    required this.email,
    required this.name,
    required this.role,
    required this.company,
    this.org,
    this.interests = const [],
    this.profilePhotoUrl,
    this.location,
    this.state,
    this.designation,
    this.employeeId,
    this.employmentType,
    this.department,
    this.teamDescription,
    this.managerName,
    this.joiningDate,
    this.birthday,
    this.recognition,
    this.enabledTabs = const [],
    this.enabledGames,
    this.canCreateContests = false,
    this.faceIdEnrolled = false,
    this.faceIdAtPunch = false,
    this.placementsEnabled = false,
    this.payrollLockEnabled = false,
    this.sowakaDefaultLogo = false,
    this.homeActionsFirst = false,
    this.handsFreePunchAvailable = false,
    this.handsFreePunchOn = false,
    this.handsFreePermission,
  });

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: json['id'] as String? ?? '',
      email: json['email'] as String? ?? '',
      name: json['name'] as String? ?? 'User',
      role: json['role'] as String? ?? 'employee',
      // Never the product's name as a stand-in for an employer: one build
      // serves every company on the platform.
      company: json['company'] as String? ?? '',
      org: _optionalString(json['org']),
      interests: [
        for (final value in (json['interests'] as List<dynamic>? ?? const []))
          '$value',
      ],
      profilePhotoUrl: _optionalString(json['profilePhotoUrl']),
      location: _optionalString(json['location']),
      state: _optionalString(json['state']),
      designation: _optionalString(json['designation']),
      employeeId: _optionalString(json['employeeId']),
      employmentType: _optionalString(json['employmentType']),
      department: _optionalString(json['department']),
      teamDescription: _optionalString(json['teamDescription']),
      managerName: _optionalString(json['managerName']),
      joiningDate: _optionalString(json['joiningDate']),
      birthday: _optionalString(json['birthday']),
      recognition: json['recognition'] is Map<String, dynamic>
          ? UserRecognition.fromJson(
              json['recognition'] as Map<String, dynamic>,
            )
          : null,
      enabledTabs: [
        for (final value in (json['enabledTabs'] as List<dynamic>? ?? const []))
          '$value',
      ],
      enabledGames: json['enabledGames'] is List
          ? [for (final value in json['enabledGames'] as List) '$value']
          : null,
      canCreateContests: json['canCreateContests'] == true,
      faceIdEnrolled: _faceId(json, 'enrolled'),
      faceIdAtPunch: _faceId(json, 'atPunch'),
      placementsEnabled: _feature(json, 'placements'),
      payrollLockEnabled: _feature(json, 'payrollLock'),
      sowakaDefaultLogo: _feature(json, 'sowakaLogo'),
      homeActionsFirst: _feature(json, 'homeActions'),
      handsFreePunchAvailable: _feature(json, 'handsFreePunch'),
      handsFreePunchOn: json['handsFreePunch'] is Map && (json['handsFreePunch'] as Map)['on'] == true,
      handsFreePermission: json['handsFreePunch'] is Map ? _optionalString((json['handsFreePunch'] as Map)['permission']) : null,
    );
  }

  static bool _faceId(Map<String, dynamic> json, String key) {
    final face = json['faceId'];
    return face is Map && face[key] == true;
  }

  static bool _feature(Map<String, dynamic> json, String key) {
    final features = json['features'];
    return features is Map && features[key] == true;
  }

  final String id;
  final String email;
  final String name;
  final String role;
  final String company;
  /// The company id, which decides whose brand the app wears.
  final String? org;

  /// Picked once at onboarding; captured, not yet used.
  final List<String> interests;

  final String? profilePhotoUrl;
  final String? location;
  final String? state;
  final String? designation;
  final String? employeeId;
  final String? employmentType;
  final String? department;
  final String? teamDescription;
  final String? managerName;
  final String? joiningDate;
  final String? birthday;
  final UserRecognition? recognition;

  /// Which tabs this person's company shows, by key, in the order the bottom
  /// bar draws them. Empty means the company was never given a list, and the
  /// app falls back to the four it has always had.
  final List<String> enabledTabs;

  /// The games switched on for the company, from the server. Null from a
  /// server that predates the list: then the Games tab alone decides.
  final List<String>? enabledGames;

  /// May start a contest (caption, photo, Most Likely) from the composer.
  /// Granted per person by the server, which refuses a contest without it.
  final bool canCreateContests;

  /// Face ID: whether this person has set it up, and whether their punches
  /// in the app are checked against it. Someone not set up does so at their
  /// first checked punch. Both false from a server that predates Face ID.
  final bool faceIdEnrolled;
  final bool faceIdAtPunch;

  /// Actions › Placements: the clients, candidates and placements of a
  /// recruitment company, switched on per company by the server
  /// (`features.placements`). False when the field is missing, so every other
  /// company, and a server that predates it, never sees the card.
  final bool placementsEnabled;

  /// Payroll opens behind the phone's own lock, where the company switched it on
  /// (`features.payrollLock`). False when missing: Payroll opens as before.
  final bool payrollLockEnabled;

  /// The header shows Sowaka's logo when the app has no logo for this company
  /// (`features.sowakaLogo`). False when missing: the header's old default.
  final bool sowakaDefaultLogo;

  /// The app opens on Quick Actions (the Actions tab), and back returns there,
  /// where the company switched it on (`features.homeActions`). False when
  /// missing: Connect, as before.
  final bool homeActionsFirst;

  /// Hands-free punch (attendance/data/hands_free_punch.dart): offered by the
  /// company (`features.handsFreePunch`), turned on by this person, and the
  /// location access their phone gave ('always' or 'while_using'). All off
  /// from a server that predates it.
  final bool handsFreePunchAvailable;
  final bool handsFreePunchOn;
  final String? handsFreePermission;

  Map<String, dynamic> toJson() => {
    'id': id,
    'email': email,
    'name': name,
    'role': role,
    'company': company,
    'org': org,
    'interests': interests,
    'profilePhotoUrl': profilePhotoUrl,
    'location': location,
    'state': state,
    'designation': designation,
    'employeeId': employeeId,
    'employmentType': employmentType,
    'department': department,
    'teamDescription': teamDescription,
    'managerName': managerName,
    'joiningDate': joiningDate,
    'birthday': birthday,
    'recognition': recognition?.toJson(),
    'enabledTabs': enabledTabs,
    if (enabledGames != null) 'enabledGames': enabledGames,
    'canCreateContests': canCreateContests,
    'faceId': {
      'enrolled': faceIdEnrolled,
      'atPunch': faceIdAtPunch,
    },
    'features': {'placements': placementsEnabled, 'payrollLock': payrollLockEnabled, 'sowakaLogo': sowakaDefaultLogo, 'homeActions': homeActionsFirst, 'handsFreePunch': handsFreePunchAvailable},
    'handsFreePunch': {'on': handsFreePunchOn, 'permission': handsFreePermission},
  };

  AuthUser copyWith({String? profilePhotoUrl, List<String>? interests, bool? handsFreePunchOn, String? handsFreePermission}) => AuthUser(
    id: id,
    email: email,
    name: name,
    role: role,
    company: company,
    org: org,
    interests: interests ?? this.interests,
    profilePhotoUrl: profilePhotoUrl ?? this.profilePhotoUrl,
    location: location,
    state: state,
    designation: designation,
    employeeId: employeeId,
    employmentType: employmentType,
    department: department,
    teamDescription: teamDescription,
    managerName: managerName,
    joiningDate: joiningDate,
    birthday: birthday,
    recognition: recognition,
    enabledTabs: enabledTabs,
    enabledGames: enabledGames,
    canCreateContests: canCreateContests,
    faceIdEnrolled: faceIdEnrolled,
    faceIdAtPunch: faceIdAtPunch,
    placementsEnabled: placementsEnabled,
    payrollLockEnabled: payrollLockEnabled,
    sowakaDefaultLogo: sowakaDefaultLogo,
    homeActionsFirst: homeActionsFirst,
    handsFreePunchAvailable: handsFreePunchAvailable,
    handsFreePunchOn: handsFreePunchOn ?? this.handsFreePunchOn,
    handsFreePermission: handsFreePermission ?? this.handsFreePermission,
  );
}

class UserRecognition {
  const UserRecognition({required this.label, required this.period});

  factory UserRecognition.fromJson(Map<String, dynamic> json) {
    return UserRecognition(
      label: json['label'] as String? ?? '',
      period: json['period'] as String? ?? '',
    );
  }

  final String label;
  final String period;

  Map<String, dynamic> toJson() => {'label': label, 'period': period};
}

class AuthSession {
  const AuthSession({required this.token, required this.user});

  factory AuthSession.fromJson(Map<String, dynamic> json) {
    return AuthSession(
      token: json['token'] as String? ?? '',
      user: AuthUser.fromJson(json['user'] as Map<String, dynamic>? ?? {}),
    );
  }

  final String token;
  final AuthUser user;

  Map<String, dynamic> toJson() => {'token': token, 'user': user.toJson()};

  AuthSession copyWith({AuthUser? user}) =>
      AuthSession(token: token, user: user ?? this.user);

  /// The same session with this person's hands-free punch choice.
  AuthSession withHandsFree({required bool on, String? permission}) =>
      copyWith(user: user.copyWith(handsFreePunchOn: on, handsFreePermission: permission));
}

String? _optionalString(Object? value) {
  if (value is! String || value.trim().isEmpty) return null;
  return value;
}
