import React from 'react';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected panel error occurred.'
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Admin/Doctor UI ErrorBoundary caught:', error?.message, errorInfo?.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="w-full min-h-[40vh] flex flex-col items-center justify-center p-6 text-center">
          <h2 className="text-xl font-semibold text-gray-800 mb-2">Unable to render this panel</h2>
          <p className="text-sm text-gray-600 mb-4 max-w-md">{this.state.errorMessage}</p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, errorMessage: '' });
              window.location.reload();
            }}
            className="px-5 py-2 bg-primary text-white text-sm rounded-full hover:opacity-90"
          >
            Reload Portal
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
